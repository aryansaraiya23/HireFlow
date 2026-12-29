import { createHash } from 'node:crypto';
import path from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, type HireFlowDb } from '../db/index.js';
import {
  applications,
  candidateProfiles,
  candidateResumes,
  companyMembers,
  jobs,
} from '../db/schema.js';
import type { AuthenticatedUser } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

export const MAX_RESUME_BYTES = 2 * 1024 * 1024; // 2 MiB
export const ALLOWED_RESUME_MIME = 'application/pdf';

type DbTx = Parameters<Parameters<HireFlowDb['transaction']>[0]>[0];

export interface ResumeMetadata {
  id: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  createdAt: Date;
}

export interface ResumeBinaryPayload {
  id: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  fileData: Buffer;
}

export interface ValidatedPdfUpload {
  originalFilename: string;
  mimeType: 'application/pdf';
  sizeBytes: number;
  contentHash: string;
  fileData: Buffer;
}

/**
 * Acquires a transaction-scoped per-candidate advisory lock so resume replacement,
 * explicit removal, and application submission serialize cleanly without deadlocks.
 * Lock ordering invariant: whenever jobs are locked too, lock jobs FIRST, then call this.
 */
export async function acquireCandidateResumeLock(
  tx: DbTx,
  candidateUserId: string,
): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`resume:${candidateUserId}`}, 0))`);
}

export function sanitizePdfFilename(rawFilename: string | undefined | null): string {
  const base = path.posix.basename((rawFilename ?? '').replace(/\\/g, '/'));
  // Strip control characters, quotes, semicolons, and path-unsafe characters
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F"';<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  let name = cleaned.length > 0 ? cleaned : 'resume.pdf';
  if (!name.toLowerCase().endsWith('.pdf')) {
    name = `${name}.pdf`;
  }
  if (name.length > 255) {
    name = `${name.slice(0, 251)}.pdf`;
  }
  // Handle degenerate ".pdf"
  if (name.toLowerCase() === '.pdf') {
    return 'resume.pdf';
  }
  return name;
}

export function encodeContentDisposition(
  mode: 'inline' | 'attachment',
  filename: string,
): string {
  const safe = sanitizePdfFilename(filename);
  const asciiFallback = safe.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safe);
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function validatePdfUpload(file: {
  buffer?: Buffer;
  mimetype?: string;
  originalname?: string;
}): ValidatedPdfUpload {
  const buffer = file.buffer;
  if (!buffer || buffer.length === 0) {
    throw new AppError('Uploaded resume file is empty.', 400, 'EMPTY_FILE');
  }
  if (buffer.length > MAX_RESUME_BYTES) {
    throw new AppError('Resume PDF must be 2 MB or smaller.', 413, 'FILE_TOO_LARGE');
  }
  if (file.mimetype !== ALLOWED_RESUME_MIME) {
    throw new AppError('Only PDF files (application/pdf) are allowed.', 415, 'INVALID_PDF_TYPE');
  }

  // Validate actual PDF magic bytes (%PDF-1.x or %PDF-2.x) — never trust browser MIME alone
  if (buffer.length < 8) {
    throw new AppError('Uploaded file is not a valid PDF document.', 415, 'INVALID_PDF_SIGNATURE');
  }
  const header = buffer.subarray(0, 8).toString('ascii');
  if (!/^%PDF-[12]\.\d/.test(header)) {
    throw new AppError(
      'Uploaded file does not have a valid PDF signature.',
      415,
      'INVALID_PDF_SIGNATURE',
    );
  }

  // Verify the PDF trailer contains %%EOF to catch truncated or spoofed payloads
  const tailStart = Math.max(0, buffer.length - 1024);
  const tail = buffer.subarray(tailStart).toString('latin1');
  if (!tail.includes('%%EOF')) {
    throw new AppError(
      'Uploaded PDF appears truncated or malformed.',
      400,
      'MALFORMED_PDF',
    );
  }

  const originalFilename = sanitizePdfFilename(file.originalname);
  const contentHash = createHash('sha256').update(buffer).digest('hex');

  return {
    originalFilename,
    mimeType: 'application/pdf',
    sizeBytes: buffer.length,
    contentHash,
    fileData: buffer,
  };
}

export async function getCurrentResumeMetadata(
  candidateUserId: string,
): Promise<ResumeMetadata | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: candidateResumes.id,
      originalFilename: candidateResumes.originalFilename,
      mimeType: candidateResumes.mimeType,
      sizeBytes: candidateResumes.sizeBytes,
      contentHash: candidateResumes.contentHash,
      createdAt: candidateResumes.createdAt,
    })
    .from(candidateProfiles)
    .innerJoin(
      candidateResumes,
      and(
        eq(candidateResumes.id, candidateProfiles.currentResumeVersionId),
        eq(candidateResumes.candidateUserId, candidateProfiles.userId),
      ),
    )
    .where(eq(candidateProfiles.userId, candidateUserId))
    .limit(1);

  return row ?? null;
}

export async function replaceCandidateResume(
  candidateUserId: string,
  validated: ValidatedPdfUpload,
): Promise<{
  resume: ResumeMetadata;
  previousDeleted: boolean;
  previousPreserved: boolean;
}> {
  const db = getDb();

  return db.transaction(async (tx) => {
    await acquireCandidateResumeLock(tx, candidateUserId);

    const [profile] = await tx
      .select({
        id: candidateProfiles.id,
        currentResumeVersionId: candidateProfiles.currentResumeVersionId,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candidateUserId))
      .for('update');

    if (!profile) {
      throw new AppError(
        'Create your candidate profile before uploading a resume.',
        404,
        'PROFILE_NOT_FOUND',
      );
    }

    const previousVersionId = profile.currentResumeVersionId;

    // Always insert a new immutable row — never update candidate_resumes
    const [inserted] = await tx
      .insert(candidateResumes)
      .values({
        candidateUserId,
        originalFilename: validated.originalFilename,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        contentHash: validated.contentHash,
        fileData: validated.fileData,
      })
      .returning({
        id: candidateResumes.id,
        originalFilename: candidateResumes.originalFilename,
        mimeType: candidateResumes.mimeType,
        sizeBytes: candidateResumes.sizeBytes,
        contentHash: candidateResumes.contentHash,
        createdAt: candidateResumes.createdAt,
      });

    await tx
      .update(candidateProfiles)
      .set({
        currentResumeVersionId: inserted.id,
        updatedAt: new Date(),
      })
      .where(eq(candidateProfiles.id, profile.id));

    let previousDeleted = false;
    let previousPreserved = false;

    if (previousVersionId) {
      const [{ refCount }] = await tx
        .select({ refCount: sql<number>`count(*)::int` })
        .from(applications)
        .where(eq(applications.resumeVersionId, previousVersionId));

      if (refCount === 0) {
        await tx
          .delete(candidateResumes)
          .where(
            and(
              eq(candidateResumes.id, previousVersionId),
              eq(candidateResumes.candidateUserId, candidateUserId),
            ),
          );
        previousDeleted = true;
      } else {
        previousPreserved = true;
      }
    }

    return {
      resume: inserted,
      previousDeleted,
      previousPreserved,
    };
  });
}

export async function removeCandidateCurrentResume(candidateUserId: string): Promise<{
  removedVersionId: string;
  deleted: boolean;
  preservedForApplications: boolean;
}> {
  const db = getDb();

  return db.transaction(async (tx) => {
    await acquireCandidateResumeLock(tx, candidateUserId);

    const [profile] = await tx
      .select({
        id: candidateProfiles.id,
        currentResumeVersionId: candidateProfiles.currentResumeVersionId,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candidateUserId))
      .for('update');

    if (!profile || !profile.currentResumeVersionId) {
      throw new AppError('No current resume uploaded to remove.', 404, 'RESUME_NOT_FOUND');
    }

    const removedVersionId = profile.currentResumeVersionId;

    await tx
      .update(candidateProfiles)
      .set({
        currentResumeVersionId: null,
        updatedAt: new Date(),
      })
      .where(eq(candidateProfiles.id, profile.id));

    const [{ refCount }] = await tx
      .select({ refCount: sql<number>`count(*)::int` })
      .from(applications)
      .where(eq(applications.resumeVersionId, removedVersionId));

    let deleted = false;
    let preservedForApplications = false;

    if (refCount === 0) {
      await tx
        .delete(candidateResumes)
        .where(
          and(
            eq(candidateResumes.id, removedVersionId),
            eq(candidateResumes.candidateUserId, candidateUserId),
          ),
        );
      deleted = true;
    } else {
      preservedForApplications = true;
    }

    return {
      removedVersionId,
      deleted,
      preservedForApplications,
    };
  });
}

export async function loadCandidateCurrentResumeBinary(
  candidateUserId: string,
): Promise<ResumeBinaryPayload> {
  const db = getDb();
  const [row] = await db
    .select({
      id: candidateResumes.id,
      originalFilename: candidateResumes.originalFilename,
      mimeType: candidateResumes.mimeType,
      sizeBytes: candidateResumes.sizeBytes,
      fileData: candidateResumes.fileData,
    })
    .from(candidateProfiles)
    .innerJoin(
      candidateResumes,
      and(
        eq(candidateResumes.id, candidateProfiles.currentResumeVersionId),
        eq(candidateResumes.candidateUserId, candidateProfiles.userId),
      ),
    )
    .where(eq(candidateProfiles.userId, candidateUserId))
    .limit(1);

  if (!row) {
    throw new AppError('No uploaded resume found.', 404, 'RESUME_NOT_FOUND');
  }
  return row;
}

export async function authorizeAndLoadApplicationResumeBinary(
  user: AuthenticatedUser,
  applicationId: string,
): Promise<ResumeBinaryPayload> {
  const db = getDb();

  const [appRow] = await db
    .select({
      id: applications.id,
      jobId: applications.jobId,
      candidateUserId: applications.candidateUserId,
      resumeVersionId: applications.resumeVersionId,
      companyId: jobs.companyId,
    })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(eq(applications.id, applicationId))
    .limit(1);

  if (!appRow) {
    throw new AppError('Application not found.', 404, 'APPLICATION_NOT_FOUND');
  }

  if (user.role === 'candidate') {
    if (appRow.candidateUserId !== user.userId) {
      throw new AppError(
        'You do not have permission to access this application resume.',
        403,
        'FORBIDDEN',
      );
    }
  } else if (user.role === 'recruiter') {
    const [membership] = await db
      .select({ id: companyMembers.id })
      .from(companyMembers)
      .where(
        and(
          eq(companyMembers.userId, user.userId),
          eq(companyMembers.companyId, appRow.companyId),
          eq(companyMembers.status, 'active'),
        ),
      )
      .limit(1);

    if (!membership) {
      throw new AppError(
        'You do not have permission to access resumes for this company.',
        403,
        'FORBIDDEN',
      );
    }
  } else {
    throw new AppError('Access denied.', 403, 'FORBIDDEN');
  }

  if (!appRow.resumeVersionId) {
    throw new AppError(
      'No uploaded PDF resume is attached to this application.',
      404,
      'RESUME_NOT_FOUND',
    );
  }

  // Strictly load ONLY the exact version attached to this application (never current resume)
  const [resumeRow] = await db
    .select({
      id: candidateResumes.id,
      originalFilename: candidateResumes.originalFilename,
      mimeType: candidateResumes.mimeType,
      sizeBytes: candidateResumes.sizeBytes,
      fileData: candidateResumes.fileData,
    })
    .from(candidateResumes)
    .where(
      and(
        eq(candidateResumes.id, appRow.resumeVersionId),
        eq(candidateResumes.candidateUserId, appRow.candidateUserId),
      ),
    )
    .limit(1);

  if (!resumeRow) {
    throw new AppError('Resume file not found.', 404, 'RESUME_NOT_FOUND');
  }

  return resumeRow;
}
