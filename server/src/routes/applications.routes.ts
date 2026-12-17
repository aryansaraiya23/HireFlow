import { desc, eq } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { applications, candidateProfiles, companies, jobs } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

export const applicationsRouter = Router();

applicationsRouter.use(requireAuth, requireRole('candidate'));

const applySchema = z.object({
  jobId: z.string().uuid('Invalid job ID.'),
  coverNote: z
    .string()
    .trim()
    .max(2000, 'Cover note must be 2000 characters or fewer.')
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code === '23505' || record.cause?.code === '23505';
}

// Candidate: apply to an open job (locks job row FOR UPDATE and enforces unique application)
applicationsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = applySchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid application input.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const { jobId, coverNote } = parsed.data;
    const candidateUserId = req.user!.userId;
    const db = getDb();

    const created = await db.transaction(async (tx) => {
      const [profile] = await tx
        .select({
          id: candidateProfiles.id,
          location: candidateProfiles.location,
          summary: candidateProfiles.summary,
          skills: candidateProfiles.skills,
          resumeUrl: candidateProfiles.resumeUrl,
        })
        .from(candidateProfiles)
        .where(eq(candidateProfiles.userId, candidateUserId))
        .limit(1);

      if (
        !profile ||
        !profile.location.trim() ||
        !profile.summary.trim() ||
        profile.skills.length === 0
      ) {
        throw new AppError(
          'Complete your candidate profile (location, summary, and at least one skill) before applying.',
          400,
          'PROFILE_INCOMPLETE',
        );
      }

      // Lock the job row to prevent race conditions with concurrent job closure
      const [lockedJob] = await tx
        .select({ id: jobs.id, status: jobs.status })
        .from(jobs)
        .where(eq(jobs.id, jobId))
        .for('update');

      if (!lockedJob) {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }

      if (lockedJob.status !== 'open') {
        throw new AppError(
          'This job is not currently accepting applications.',
          409,
          'JOB_NOT_OPEN',
        );
      }

      const [inserted] = await tx
        .insert(applications)
        .values({
          jobId,
          candidateUserId,
          coverNote,
          resumeUrlSnapshot: profile.resumeUrl,
          status: 'applied',
        })
        .returning();

      return inserted;
    });

    res.status(201).json({
      success: true,
      data: {
        application: created,
      },
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      next(new AppError('You have already applied to this job.', 409, 'ALREADY_APPLIED'));
      return;
    }
    next(err);
  }
});

// Candidate: view only their own submitted applications
applicationsRouter.get('/me', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const candidateUserId = req.user!.userId;
    const db = getDb();

    const rows = await db
      .select({
        id: applications.id,
        jobId: applications.jobId,
        status: applications.status,
        coverNote: applications.coverNote,
        resumeUrlSnapshot: applications.resumeUrlSnapshot,
        appliedAt: applications.appliedAt,
        updatedAt: applications.updatedAt,
        job: {
          id: jobs.id,
          title: jobs.title,
          location: jobs.location,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          status: jobs.status,
        },
        company: {
          id: companies.id,
          name: companies.name,
          slug: companies.slug,
          industry: companies.industry,
        },
      })
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(eq(applications.candidateUserId, candidateUserId))
      .orderBy(desc(applications.appliedAt));

    res.status(200).json({
      success: true,
      data: {
        applications: rows,
      },
    });
  } catch (err) {
    next(err);
  }
});
