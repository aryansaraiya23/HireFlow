import { and, eq } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { candidateProfiles, candidateResumes, users } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { createUserRateLimiter } from '../middleware/rateLimit.js';
import { extractPdfTextInWorker } from '../services/pdf-extract.service.js';
import { sanitizeResumeTextForLlm } from '../services/pii-sanitizer.service.js';
import { runResumeFieldExtraction } from '../services/resume-extraction.service.js';
import {
  MAX_RESUME_BYTES,
  authorizeAndLoadApplicationResumeBinary,
  encodeContentDisposition,
  getCurrentResumeMetadata,
  loadCandidateCurrentResumeBinary,
  removeCandidateCurrentResume,
  replaceCandidateResume,
  validatePdfUpload,
  type ResumeBinaryPayload,
} from '../services/resume.service.js';

export const resumesRouter = Router();

resumesRouter.use(requireAuth);

const uuidSchema = z.string().uuid('Invalid application ID.');

const extractRequestSchema = z
  .object({
    processingMode: z.enum(['gemini', 'deterministic']),
    geminiConsentAccepted: z.boolean().optional(),
  })
  .strict();

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RESUME_BYTES,
    files: 1,
  },
});

const uploadRateLimiter = createUserRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'resume_upload',
  message: 'Too many resume uploads. Please wait a few minutes and try again.',
});

const extractRateLimiter = createUserRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'resume_extract',
  message: 'Too many resume extraction requests. Please wait a few minutes and try again.',
});

// Prevents uncontrolled duplicate extraction requests for the same candidate + resume version
const inFlightExtractions = new Set<string>();

function parseSinglePdfUpload(req: Request, res: Response, next: NextFunction): void {
  uploadMemory.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        next(new AppError('Resume PDF must be 2 MB or smaller.', 413, 'FILE_TOO_LARGE'));
        return;
      }
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
        next(new AppError('Upload exactly one PDF file using field "file".', 400, 'INVALID_UPLOAD'));
        return;
      }
      next(new AppError('Invalid file upload request.', 400, 'INVALID_UPLOAD'));
      return;
    }
    next(new AppError('Invalid multipart upload payload.', 400, 'INVALID_UPLOAD'));
  });
}

function sendPrivatePdf(
  res: Response,
  payload: ResumeBinaryPayload,
  disposition: 'inline' | 'attachment',
): void {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', String(payload.fileData.length));
  res.setHeader(
    'Content-Disposition',
    encodeContentDisposition(disposition, payload.originalFilename),
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.status(200).send(payload.fileData);
}

// Candidate: get current uploaded resume metadata (never returns PDF bytes)
resumesRouter.get(
  '/me',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const resume = await getCurrentResumeMetadata(req.user!.userId);
      res.status(200).json({
        success: true,
        data: { resume },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Candidate: upload or replace current resume (always creates a new immutable version)
resumesRouter.post(
  '/me',
  requireRole('candidate'),
  uploadRateLimiter,
  parseSinglePdfUpload,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new AppError('Please attach a PDF file under the "file" field.', 400, 'FILE_REQUIRED');
      }

      const validated = validatePdfUpload({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        originalname: req.file.originalname,
      });

      const result = await replaceCandidateResume(req.user!.userId, validated);

      res.status(201).json({
        success: true,
        data: {
          resume: result.resume,
          previousDeleted: result.previousDeleted,
          previousPreserved: result.previousPreserved,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Candidate: explicitly remove current resume without replacement
resumesRouter.delete(
  '/me',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await removeCandidateCurrentResume(req.user!.userId);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Candidate: view own current resume inline
resumesRouter.get(
  '/me/view',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payload = await loadCandidateCurrentResumeBinary(req.user!.userId);
      sendPrivatePdf(res, payload, 'inline');
    } catch (err) {
      next(err);
    }
  },
);

// Candidate: download own current resume as attachment
resumesRouter.get(
  '/me/download',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payload = await loadCandidateCurrentResumeBinary(req.user!.userId);
      sendPrivatePdf(res, payload, 'attachment');
    } catch (err) {
      next(err);
    }
  },
);

// Candidate: explicitly extract structured profile suggestions from their CURRENT resume only.
// Never saves to candidate_profiles and never triggers M10 embedding sync.
resumesRouter.post(
  '/me/extract',
  requireRole('candidate'),
  extractRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    const candidateUserId = req.user!.userId;
    let lockKey: string | null = null;

    try {
      const parsedBody = extractRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        const firstIssue =
          parsedBody.error.issues[0]?.message ??
          'Explicit processingMode ("gemini" or "deterministic") is required.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const { processingMode, geminiConsentAccepted } = parsedBody.data;
      if (processingMode === 'gemini' && geminiConsentAccepted !== true) {
        throw new AppError(
          'Explicit consent is required before sending redacted resume text to Google Gemini API Free Tier.',
          400,
          'GEMINI_CONSENT_REQUIRED',
        );
      }

      const db = getDb();

      // Capture the exact current resume version ID and candidate's known name for PII redaction
      const [current] = await db
        .select({
          resumeVersionId: candidateResumes.id,
          fileData: candidateResumes.fileData,
          fullName: users.fullName,
        })
        .from(candidateProfiles)
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .innerJoin(
          candidateResumes,
          and(
            eq(candidateResumes.id, candidateProfiles.currentResumeVersionId),
            eq(candidateResumes.candidateUserId, candidateProfiles.userId),
          ),
        )
        .where(eq(candidateProfiles.userId, candidateUserId))
        .limit(1);

      if (!current) {
        throw new AppError(
          'Upload a PDF resume before requesting profile autofill extraction.',
          404,
          'RESUME_NOT_FOUND',
        );
      }

      const capturedVersionId = current.resumeVersionId;
      lockKey = `${candidateUserId}:${capturedVersionId}`;

      if (inFlightExtractions.has(lockKey)) {
        throw new AppError(
          'An extraction request is already in progress for your current resume.',
          409,
          'EXTRACTION_IN_PROGRESS',
        );
      }
      inFlightExtractions.add(lockKey);

      // 1. Parse PDF text inside an isolated Worker Thread (with V8 resourceLimits + hard timeout)
      const parsedPdf = await extractPdfTextInWorker(current.fileData);

      // 2. Redact directly identifiable PII before external processing
      const sanitizedText = sanitizeResumeTextForLlm(parsedPdf.text, current.fullName);

      // 3. Extract structured suggestions using candidate's explicit processing choice
      const outcome = await runResumeFieldExtraction(sanitizedText, {
        processingMode,
        geminiConsentAccepted,
      });

      // 4. Re-verify that the captured version is still the candidate's current resume
      const [latestProfile] = await db
        .select({ currentResumeVersionId: candidateProfiles.currentResumeVersionId })
        .from(candidateProfiles)
        .where(eq(candidateProfiles.userId, candidateUserId))
        .limit(1);

      if (!latestProfile || latestProfile.currentResumeVersionId !== capturedVersionId) {
        throw new AppError(
          'Your current resume changed while extraction was running. Please re-run extraction on your latest resume.',
          409,
          'STALE_RESUME_VERSION',
        );
      }

      res.status(200).json({
        success: true,
        data: {
          resumeVersionId: capturedVersionId,
          source: outcome.source,
          fallbackReason: outcome.fallbackReason,
          modelUsed: outcome.modelUsed,
          geminiRequestSent: outcome.geminiRequestSent,
          warnings: outcome.warnings,
          privacyNotice: outcome.privacyNotice,
          suggestions: outcome.suggestions,
        },
      });
    } catch (err) {
      next(err);
    } finally {
      if (lockKey) {
        inFlightExtractions.delete(lockKey);
      }
    }
  },
);

// Owning candidate OR active company recruiter: view exact application-linked resume inline
resumesRouter.get(
  '/applications/:applicationId/view',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.applicationId);
      if (!idCheck.success) {
        throw new AppError('Invalid application ID.', 400, 'VALIDATION_ERROR');
      }

      const payload = await authorizeAndLoadApplicationResumeBinary(req.user!, idCheck.data);
      sendPrivatePdf(res, payload, 'inline');
    } catch (err) {
      next(err);
    }
  },
);

// Owning candidate OR active company recruiter: download exact application-linked resume
resumesRouter.get(
  '/applications/:applicationId/download',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.applicationId);
      if (!idCheck.success) {
        throw new AppError('Invalid application ID.', 400, 'VALIDATION_ERROR');
      }

      const payload = await authorizeAndLoadApplicationResumeBinary(req.user!, idCheck.data);
      sendPrivatePdf(res, payload, 'attachment');
    } catch (err) {
      next(err);
    }
  },
);
