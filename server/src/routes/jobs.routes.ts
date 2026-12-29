import { and, desc, eq, gte, ilike, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { buildExactCosineSimilaritySql, buildLocationSqlCondition } from '../db/filters.js';
import { getDb } from '../db/index.js';
import {
  applications,
  candidateProfiles,
  candidateResumes,
  companies,
  companyMembers,
  jobInvitations,
  jobs,
  notifications,
  users,
} from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  computeJobCanonicalHash,
  getActiveEmbeddingProvider,
  normalizeSqlCosineSimilarity,
  resolveFreshCandidateEmbedding,
  resolveFreshCandidateScalarEmbedding,
  resolveFreshJobEmbedding,
  resolveFreshJobScalarEmbedding,
  triggerJobEmbeddingSync,
} from '../services/embedding.service.js';
import {
  scoreCandidateForJob,
  scoreJobForQuery,
  type MatchExplanation,
} from '../services/matching.service.js';
import {
  extractCompanyIntent,
  extractLocationIntent,
  getSkillFilterVariants,
  hasMeaningfulSearchTerms,
  normalizeSearchQuery,
  type ExtractedCompanyIntent,
} from '../services/query-normalization.service.js';

export const jobsRouter = Router();

jobsRouter.use(requireAuth);

const uuidSchema = z.string().uuid('Invalid job ID.');

const jobInputSchema = z
  .object({
    title: z.string().trim().min(3, 'Job title must be at least 3 characters.').max(150),
    description: z
      .string()
      .trim()
      .min(20, 'Job description must be at least 20 characters.')
      .max(5000),
    location: z.string().trim().min(2, 'Location is required.').max(120),
    workMode: z.enum(['onsite', 'remote', 'hybrid']).default('onsite'),
    employmentType: z
      .enum(['full_time', 'part_time', 'internship', 'contract'])
      .default('full_time'),
    experienceMinYears: z.coerce.number().int().min(0, 'Minimum experience cannot be negative.').max(50).default(0),
    experienceMaxYears: z.coerce.number().int().min(0).max(50).nullable().optional().default(null),
    salaryMin: z.coerce.number().int().min(0, 'Minimum salary cannot be negative.').nullable().optional().default(null),
    salaryMax: z.coerce.number().int().min(0, 'Maximum salary cannot be negative.').nullable().optional().default(null),
    salaryCurrency: z.string().trim().min(3).max(10).default('INR'),
    totalVacancies: z.coerce
      .number()
      .int()
      .min(1, 'Total vacancies must be at least 1.')
      .max(10000)
      .default(1),
    skillsRequired: z
      .array(z.string().trim().min(1).max(60))
      .transform((items) => Array.from(new Set(items.map((s) => s.trim()).filter(Boolean))))
      .refine((items) => items.length >= 1, { message: 'Add at least one required skill.' })
      .refine((items) => items.length <= 30, { message: 'Maximum 30 skills allowed.' }),
  })
  .refine(
    (data) =>
      data.experienceMaxYears === null || data.experienceMaxYears >= data.experienceMinYears,
    {
      message: 'Maximum experience must be greater than or equal to minimum experience.',
    },
  )
  .refine(
    (data) =>
      data.salaryMin === null || data.salaryMax === null || data.salaryMax >= data.salaryMin,
    {
      message: 'Maximum salary must be greater than or equal to minimum salary.',
    },
  );

const searchJobsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  location: z.string().trim().max(100).optional(),
  workMode: z.enum(['onsite', 'remote', 'hybrid']).optional(),
  employmentType: z.enum(['full_time', 'part_time', 'internship', 'contract']).optional(),
  skill: z.string().trim().max(60).optional(),
  minExp: z.coerce.number().int().min(0).max(50).optional(),
  maxExp: z.coerce.number().int().min(0).max(50).optional(),
  mode: z.enum(['keyword', 'semantic']).default('keyword'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const jobMatchesQuerySchema = z.object({
  availability: z.enum(['actively_looking', 'open_to_opportunities']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const jobApplicantsQuerySchema = z.object({
  sortBy: z.enum(['appliedAt', 'matchScore', 'status']).default('appliedAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

async function getActiveCompanyMembership(userId: string) {
  const db = getDb();
  const [membership] = await db
    .select({
      id: companyMembers.id,
      companyId: companyMembers.companyId,
      role: companyMembers.role,
      status: companyMembers.status,
    })
    .from(companyMembers)
    .where(and(eq(companyMembers.userId, userId), eq(companyMembers.status, 'active')))
    .limit(1);

  if (!membership) {
    throw new AppError(
      'An active company membership is required to manage company jobs.',
      403,
      'FORBIDDEN',
    );
  }

  return membership;
}

// Recruiter: list all jobs belonging to the authenticated recruiter's active company
jobsRouter.get(
  '/company/me',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const membership = await getActiveCompanyMembership(req.user!.userId);
      const db = getDb();

      const rows = await db
        .select({
          id: jobs.id,
          companyId: jobs.companyId,
          createdByUserId: jobs.createdByUserId,
          title: jobs.title,
          description: jobs.description,
          location: jobs.location,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          experienceMinYears: jobs.experienceMinYears,
          experienceMaxYears: jobs.experienceMaxYears,
          salaryMin: jobs.salaryMin,
          salaryMax: jobs.salaryMax,
          salaryCurrency: jobs.salaryCurrency,
          skillsRequired: jobs.skillsRequired,
          totalVacancies: jobs.totalVacancies,
          status: jobs.status,
          publishedAt: jobs.publishedAt,
          closedAt: jobs.closedAt,
          createdAt: jobs.createdAt,
          updatedAt: jobs.updatedAt,
          applicantCount: sql<number>`count(${applications.id})::int`,
        })
        .from(jobs)
        .leftJoin(applications, eq(jobs.id, applications.jobId))
        .where(eq(jobs.companyId, membership.companyId))
        .groupBy(jobs.id)
        .orderBy(desc(jobs.createdAt));

      res.status(200).json({
        success: true,
        data: { jobs: rows },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: create a new job (always starts as 'draft'; company & creator derived server-side)
jobsRouter.post(
  '/',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const membership = await getActiveCompanyMembership(req.user!.userId);
      const parsed = jobInputSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid job input.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const data = parsed.data;
      const db = getDb();

      const [created] = await db
        .insert(jobs)
        .values({
          companyId: membership.companyId,
          createdByUserId: req.user!.userId,
          title: data.title,
          description: data.description,
          location: data.location,
          workMode: data.workMode,
          employmentType: data.employmentType,
          experienceMinYears: data.experienceMinYears,
          experienceMaxYears: data.experienceMaxYears,
          salaryMin: data.salaryMin,
          salaryMax: data.salaryMax,
          salaryCurrency: data.salaryCurrency,
          skillsRequired: data.skillsRequired,
          totalVacancies: data.totalVacancies,
          status: 'draft',
        })
        .returning();

      triggerJobEmbeddingSync(created.id);

      res.status(201).json({
        success: true,
        data: { job: created },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: update editable fields of a draft/open job in their active company
jobsRouter.put(
  '/:jobId',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.jobId);
      if (!idCheck.success) {
        throw new AppError('Invalid job ID.', 400, 'VALIDATION_ERROR');
      }

      const membership = await getActiveCompanyMembership(req.user!.userId);
      const parsed = jobInputSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid job input.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const jobId = idCheck.data;
      const data = parsed.data;
      const db = getDb();

      const [existing] = await db
        .select({
          id: jobs.id,
          companyId: jobs.companyId,
          status: jobs.status,
          embeddingHash: jobs.embeddingHash,
          companyName: companies.name,
          industry: companies.industry,
        })
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(eq(jobs.id, jobId))
        .limit(1);

      if (!existing) {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }
      if (existing.companyId !== membership.companyId) {
        throw new AppError('You do not have permission to edit this job.', 403, 'FORBIDDEN');
      }
      if (existing.status === 'closed') {
        throw new AppError('Closed jobs cannot be edited.', 409, 'JOB_CLOSED');
      }

      const nextSemanticHash = computeJobCanonicalHash({
        title: data.title,
        companyName: existing.companyName,
        description: data.description,
        skillsRequired: data.skillsRequired,
        workMode: data.workMode,
        employmentType: data.employmentType,
        location: data.location,
        experienceMinYears: data.experienceMinYears,
        experienceMaxYears: data.experienceMaxYears,
        industry: existing.industry,
      });
      const semanticContentChanged = existing.embeddingHash !== nextSemanticHash;

      const [updated] = await db
        .update(jobs)
        .set({
          title: data.title,
          description: data.description,
          location: data.location,
          workMode: data.workMode,
          employmentType: data.employmentType,
          experienceMinYears: data.experienceMinYears,
          experienceMaxYears: data.experienceMaxYears,
          salaryMin: data.salaryMin,
          salaryMax: data.salaryMax,
          salaryCurrency: data.salaryCurrency,
          skillsRequired: data.skillsRequired,
          totalVacancies: data.totalVacancies,
          ...(semanticContentChanged
            ? {
                embedding: null,
                embeddingHash: null,
                embeddingModel: null,
                embeddingStatus: 'pending' as const,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(jobs.id, jobId), eq(jobs.companyId, membership.companyId)))
        .returning();

      triggerJobEmbeddingSync(updated.id, { resyncIfContentChanged: true });

      res.status(200).json({
        success: true,
        data: { job: updated },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: publish job (draft -> open)
jobsRouter.patch(
  '/:jobId/publish',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.jobId);
      if (!idCheck.success) {
        throw new AppError('Invalid job ID.', 400, 'VALIDATION_ERROR');
      }

      const membership = await getActiveCompanyMembership(req.user!.userId);
      const jobId = idCheck.data;
      const db = getDb();

      const [existing] = await db
        .select({
          id: jobs.id,
          companyId: jobs.companyId,
          status: jobs.status,
          publishedAt: jobs.publishedAt,
        })
        .from(jobs)
        .where(eq(jobs.id, jobId))
        .limit(1);

      if (!existing) {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }
      if (existing.companyId !== membership.companyId) {
        throw new AppError('You do not have permission to publish this job.', 403, 'FORBIDDEN');
      }

      const now = new Date();
      const [published] = await db
        .update(jobs)
        .set({
          status: 'open',
          publishedAt: existing.publishedAt ?? now,
          closedAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(jobs.id, jobId),
            eq(jobs.companyId, membership.companyId),
            inArray(jobs.status, ['draft', 'closed']),
          ),
        )
        .returning();

      if (!published) {
        throw new AppError(
          `Only draft or closed jobs can be opened (current status: ${existing.status}).`,
          409,
          'INVALID_JOB_TRANSITION',
        );
      }

      res.status(200).json({
        success: true,
        data: { job: published },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: close job (open -> closed)
jobsRouter.patch(
  '/:jobId/close',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.jobId);
      if (!idCheck.success) {
        throw new AppError('Invalid job ID.', 400, 'VALIDATION_ERROR');
      }

      const membership = await getActiveCompanyMembership(req.user!.userId);
      const jobId = idCheck.data;
      const db = getDb();

      const [existing] = await db
        .select({ id: jobs.id, companyId: jobs.companyId, status: jobs.status })
        .from(jobs)
        .where(eq(jobs.id, jobId))
        .limit(1);

      if (!existing) {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }
      if (existing.companyId !== membership.companyId) {
        throw new AppError('You do not have permission to close this job.', 403, 'FORBIDDEN');
      }

      const now = new Date();
      const [closed] = await db
        .update(jobs)
        .set({
          status: 'closed',
          closedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(jobs.id, jobId),
            eq(jobs.companyId, membership.companyId),
            eq(jobs.status, 'open'),
          ),
        )
        .returning();

      if (!closed) {
        throw new AppError(
          `Only open jobs can be closed (current status: ${existing.status}).`,
          409,
          'INVALID_JOB_TRANSITION',
        );
      }

      res.status(200).json({
        success: true,
        data: { job: closed },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: permanently delete job ONLY if it has zero applications (race-safe via FOR UPDATE)
jobsRouter.delete(
  '/:jobId',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.jobId);
      if (!idCheck.success) {
        throw new AppError('Invalid job ID.', 400, 'VALIDATION_ERROR');
      }

      const membership = await getActiveCompanyMembership(req.user!.userId);
      const jobId = idCheck.data;
      const db = getDb();

      await db.transaction(async (tx) => {
        // Lock the job row so concurrent applications cannot be inserted while deleting
        const [lockedJob] = await tx
          .select({ id: jobs.id, companyId: jobs.companyId })
          .from(jobs)
          .where(eq(jobs.id, jobId))
          .for('update');

        if (!lockedJob) {
          throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
        }
        if (lockedJob.companyId !== membership.companyId) {
          throw new AppError('You do not have permission to delete this job.', 403, 'FORBIDDEN');
        }

        const [{ appCount }] = await tx
          .select({ appCount: sql<number>`count(*)::int` })
          .from(applications)
          .where(eq(applications.jobId, jobId));

        if (appCount > 0) {
          throw new AppError(
            'Cannot permanently delete a job with existing applications. Close it instead to preserve application history.',
            409,
            'JOB_HAS_APPLICATIONS',
          );
        }

        const jobInvRows = await tx
          .select({ id: jobInvitations.id })
          .from(jobInvitations)
          .where(eq(jobInvitations.jobId, jobId));
        const invitationIds = jobInvRows.map((inv) => inv.id);

        if (invitationIds.length > 0) {
          await tx
            .delete(notifications)
            .where(
              and(
                eq(notifications.type, 'job_invitation'),
                inArray(notifications.referenceId, invitationIds),
              ),
            );
        }

        await tx
          .delete(jobs)
          .where(and(eq(jobs.id, jobId), eq(jobs.companyId, membership.companyId)));
      });

      res.status(200).json({
        success: true,
        data: { deletedJobId: jobId },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: rank discoverable, eligible candidates against a company's job
jobsRouter.get(
  '/:jobId/matches',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.jobId);
      if (!idCheck.success) {
        throw new AppError('Invalid job ID.', 400, 'VALIDATION_ERROR');
      }

      const parsedQuery = jobMatchesQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        const firstIssue = parsedQuery.error.issues[0]?.message ?? 'Invalid match query parameters.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const { availability, page, limit } = parsedQuery.data;
      const membership = await getActiveCompanyMembership(req.user!.userId);
      const jobId = idCheck.data;
      const db = getDb();

      const [job] = await db
        .select({
          id: jobs.id,
          companyId: jobs.companyId,
          title: jobs.title,
          description: jobs.description,
          skillsRequired: jobs.skillsRequired,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          location: jobs.location,
          experienceMinYears: jobs.experienceMinYears,
          experienceMaxYears: jobs.experienceMaxYears,
          status: jobs.status,
          embedding: jobs.embedding,
          embeddingHash: jobs.embeddingHash,
          embeddingStatus: jobs.embeddingStatus,
          embeddingModel: jobs.embeddingModel,
          companyName: companies.name,
          industry: companies.industry,
        })
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(eq(jobs.id, jobId))
        .limit(1);

      if (!job) {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }
      if (job.companyId !== membership.companyId) {
        throw new AppError(
          'You do not have permission to view candidate matches for this job.',
          403,
          'FORBIDDEN',
        );
      }

      const freshJobEmbedding = await resolveFreshJobEmbedding(job);
      const jobForMatching = {
        ...job,
        embedding: freshJobEmbedding.embedding,
        embeddingStatus: freshJobEmbedding.embeddingStatus,
        embeddingModel: freshJobEmbedding.embeddingModel,
      };

      const conditions: SQL[] = [
        isNull(users.deletedAt),
        eq(users.role, 'candidate'),
        eq(candidateProfiles.isDiscoverable, true),
        ne(candidateProfiles.availability, 'not_looking'),
      ];
      if (availability) {
        conditions.push(eq(candidateProfiles.availability, availability));
      }

      const candSimilaritySql = buildExactCosineSimilaritySql(
        candidateProfiles.embedding,
        candidateProfiles.embeddingStatus,
        candidateProfiles.embeddingModel,
        freshJobEmbedding.embedding,
        freshJobEmbedding.embeddingModel,
      );

      const candRows = await db
        .select({
          userId: users.id,
          fullName: users.fullName,
          location: candidateProfiles.location,
          summary: candidateProfiles.summary,
          skills: candidateProfiles.skills,
          experience: candidateProfiles.experience,
          education: candidateProfiles.education,
          portfolioUrl: candidateProfiles.portfolioUrl,
          linkedinUrl: candidateProfiles.linkedinUrl,
          githubUrl: candidateProfiles.githubUrl,
          availability: candidateProfiles.availability,
          allowInvitations: candidateProfiles.allowInvitations,
          availabilityUpdatedAt: candidateProfiles.availabilityUpdatedAt,
          hasEmbedding: sql<boolean>`${candidateProfiles.embedding} IS NOT NULL`,
          embeddingHash: candidateProfiles.embeddingHash,
          embeddingStatus: candidateProfiles.embeddingStatus,
          embeddingModel: candidateProfiles.embeddingModel,
          semanticSimilarity: candSimilaritySql,
        })
        .from(candidateProfiles)
        .innerJoin(users, eq(candidateProfiles.userId, users.id))
        .where(and(...conditions));

      const existingApps = await db
        .select({ candidateUserId: applications.candidateUserId })
        .from(applications)
        .where(eq(applications.jobId, jobId));
      const appliedSet = new Set(existingApps.map((a) => a.candidateUserId));

      const pendingInvites = await db
        .select({
          id: jobInvitations.id,
          candidateUserId: jobInvitations.candidateUserId,
        })
        .from(jobInvitations)
        .where(and(eq(jobInvitations.jobId, jobId), eq(jobInvitations.status, 'pending')));
      const pendingInviteMap = new Map(pendingInvites.map((i) => [i.candidateUserId, i.id]));

      const ranked = (
        await Promise.all(
          candRows.map(async (cand) => {
            const freshCand = await resolveFreshCandidateScalarEmbedding({
              userId: cand.userId,
              location: cand.location,
              summary: cand.summary,
              skills: cand.skills,
              experience: cand.experience,
              education: cand.education,
              hasEmbedding: cand.hasEmbedding,
              embeddingHash: cand.embeddingHash,
              embeddingStatus: cand.embeddingStatus,
              embeddingModel: cand.embeddingModel,
            });
            const canUseSemantic =
              freshJobEmbedding.embedding !== null &&
              freshCand.isFreshReady &&
              freshCand.embeddingModel === freshJobEmbedding.embeddingModel;
            const sim = canUseSemantic
              ? normalizeSqlCosineSimilarity(cand.semanticSimilarity)
              : null;

            const match = scoreCandidateForJob(
              jobForMatching,
              {
                location: cand.location,
                summary: cand.summary,
                skills: cand.skills,
                experience: cand.experience,
                education: cand.education,
                embedding: null,
                embeddingStatus: freshCand.embeddingStatus,
                embeddingModel: freshCand.embeddingModel,
              },
              sim,
            );
            return {
              userId: cand.userId,
              fullName: cand.fullName,
              location: cand.location,
              summary: cand.summary,
              skills: cand.skills,
              experience: cand.experience,
              education: cand.education,
              portfolioUrl: cand.portfolioUrl,
              linkedinUrl: cand.linkedinUrl,
              githubUrl: cand.githubUrl,
              availability: cand.availability,
              allowInvitations: cand.allowInvitations,
              availabilityUpdatedAt: cand.availabilityUpdatedAt,
              alreadyApplied: appliedSet.has(cand.userId),
              pendingInvitationId: pendingInviteMap.get(cand.userId) ?? null,
              match,
            };
          }),
        )
      ).sort((a, b) => b.match.matchScore - a.match.matchScore);

      const total = ranked.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const offset = (page - 1) * limit;
      const paginated = ranked.slice(offset, offset + limit);

      res.status(200).json({
        success: true,
        data: {
          job: { id: job.id, title: job.title, status: job.status },
          matches: paginated,
          pagination: { page, limit, total, totalPages },
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: view applicants for a job belonging to their active company (with contextual ranking)
jobsRouter.get(
  '/:jobId/applications',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.jobId);
      if (!idCheck.success) {
        throw new AppError('Invalid job ID.', 400, 'VALIDATION_ERROR');
      }

      const parsedSort = jobApplicantsQuerySchema.safeParse(req.query);
      if (!parsedSort.success) {
        const firstIssue = parsedSort.error.issues[0]?.message ?? 'Invalid sort parameters.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const { sortBy, order } = parsedSort.data;
      const membership = await getActiveCompanyMembership(req.user!.userId);
      const jobId = idCheck.data;
      const db = getDb();

      const [job] = await db
        .select({
          id: jobs.id,
          companyId: jobs.companyId,
          title: jobs.title,
          description: jobs.description,
          skillsRequired: jobs.skillsRequired,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          location: jobs.location,
          experienceMinYears: jobs.experienceMinYears,
          experienceMaxYears: jobs.experienceMaxYears,
          status: jobs.status,
          embedding: jobs.embedding,
          embeddingHash: jobs.embeddingHash,
          embeddingStatus: jobs.embeddingStatus,
          embeddingModel: jobs.embeddingModel,
          companyName: companies.name,
          industry: companies.industry,
        })
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(eq(jobs.id, jobId))
        .limit(1);

      if (!job) {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }
      if (job.companyId !== membership.companyId) {
        throw new AppError(
          'You do not have permission to view applicants for this job.',
          403,
          'FORBIDDEN',
        );
      }

      const freshJobEmbedding = await resolveFreshJobEmbedding(job);
      const jobForMatching = {
        ...job,
        embedding: freshJobEmbedding.embedding,
        embeddingStatus: freshJobEmbedding.embeddingStatus,
        embeddingModel: freshJobEmbedding.embeddingModel,
      };

      const applicantSimilaritySql = buildExactCosineSimilaritySql(
        candidateProfiles.embedding,
        candidateProfiles.embeddingStatus,
        candidateProfiles.embeddingModel,
        freshJobEmbedding.embedding,
        freshJobEmbedding.embeddingModel,
      );

      const applicantRows = await db
        .select({
          applicationId: applications.id,
          status: applications.status,
          version: applications.version,
          coverNote: applications.coverNote,
          resumeUrlSnapshot: applications.resumeUrlSnapshot,
          uploadedResumeId: candidateResumes.id,
          uploadedResumeFilename: candidateResumes.originalFilename,
          uploadedResumeSizeBytes: candidateResumes.sizeBytes,
          uploadedResumeCreatedAt: candidateResumes.createdAt,
          appliedAt: applications.appliedAt,
          candidateUserId: users.id,
          fullName: users.fullName,
          email: users.email,
          phone: candidateProfiles.phone,
          location: candidateProfiles.location,
          summary: candidateProfiles.summary,
          skills: candidateProfiles.skills,
          experience: candidateProfiles.experience,
          education: candidateProfiles.education,
          portfolioUrl: candidateProfiles.portfolioUrl,
          linkedinUrl: candidateProfiles.linkedinUrl,
          githubUrl: candidateProfiles.githubUrl,
          hasProfile: sql<boolean>`${candidateProfiles.id} IS NOT NULL`,
          hasEmbedding: sql<boolean>`${candidateProfiles.embedding} IS NOT NULL`,
          embeddingHash: candidateProfiles.embeddingHash,
          embeddingStatus: candidateProfiles.embeddingStatus,
          embeddingModel: candidateProfiles.embeddingModel,
          semanticSimilarity: applicantSimilaritySql,
        })
        .from(applications)
        .innerJoin(users, eq(applications.candidateUserId, users.id))
        .leftJoin(candidateProfiles, eq(users.id, candidateProfiles.userId))
        .leftJoin(
          candidateResumes,
          and(
            eq(candidateResumes.id, applications.resumeVersionId),
            eq(candidateResumes.candidateUserId, applications.candidateUserId),
          ),
        )
        .where(eq(applications.jobId, jobId))
        .orderBy(desc(applications.appliedAt));

      const enriched = await Promise.all(
        applicantRows.map(async (row) => {
          let sim: number | null = null;
          let resolvedStatus: 'pending' | 'ready' | 'failed' | undefined = undefined;
          let resolvedModel: string | null = null;

          if (row.hasProfile && row.embeddingStatus) {
            const freshCand = await resolveFreshCandidateScalarEmbedding({
              userId: row.candidateUserId,
              location: row.location ?? '',
              summary: row.summary ?? '',
              skills: row.skills ?? [],
              experience: row.experience ?? [],
              education: row.education ?? [],
              hasEmbedding: Boolean(row.hasEmbedding),
              embeddingHash: row.embeddingHash,
              embeddingStatus: row.embeddingStatus,
              embeddingModel: row.embeddingModel,
            });
            resolvedStatus = freshCand.embeddingStatus;
            resolvedModel = freshCand.embeddingModel;
            if (
              freshJobEmbedding.embedding !== null &&
              freshCand.isFreshReady &&
              freshCand.embeddingModel === freshJobEmbedding.embeddingModel
            ) {
              sim = normalizeSqlCosineSimilarity(row.semanticSimilarity);
            }
          }

          const match = scoreCandidateForJob(
            jobForMatching,
            {
              location: row.location ?? '',
              summary: row.summary ?? '',
              skills: row.skills ?? [],
              experience: row.experience ?? [],
              education: row.education ?? [],
              embedding: null,
              embeddingStatus: resolvedStatus,
              embeddingModel: resolvedModel,
            },
            sim,
          );

          const {
            hasProfile: _hp,
            hasEmbedding: _he,
            embeddingHash: _eh,
            embeddingStatus: _es,
            embeddingModel: _em,
            semanticSimilarity: _ss,
            uploadedResumeId,
            uploadedResumeFilename,
            uploadedResumeSizeBytes,
            uploadedResumeCreatedAt,
            ...publicApplicant
          } = row;
          return {
            ...publicApplicant,
            uploadedResume:
              uploadedResumeId &&
              uploadedResumeFilename &&
              uploadedResumeSizeBytes &&
              uploadedResumeCreatedAt
                ? {
                    id: uploadedResumeId,
                    originalFilename: uploadedResumeFilename,
                    sizeBytes: uploadedResumeSizeBytes,
                    createdAt: uploadedResumeCreatedAt,
                  }
                : null,
            match,
          };
        }),
      );

      const dir = order === 'asc' ? 1 : -1;
      enriched.sort((a, b) => {
        if (sortBy === 'matchScore') {
          return (a.match.matchScore - b.match.matchScore) * dir;
        }
        if (sortBy === 'status') {
          return a.status.localeCompare(b.status) * dir;
        }
        return (new Date(a.appliedAt).getTime() - new Date(b.appliedAt).getTime()) * dir;
      });

      res.status(200).json({
        success: true,
        data: {
          job: { id: job.id, title: job.title, status: job.status },
          applications: enriched,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Authenticated: browse & keyword-filter open jobs with pagination (default 20, max 50)
jobsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = searchJobsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid search parameters.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const { q, location, workMode, employmentType, skill, minExp, maxExp, mode, page, limit } =
      parsed.data;
    const db = getDb();

    const hasQuery = Boolean(q && q.length > 0);
    const queryNorm = hasQuery ? normalizeSearchQuery(q!) : null;
    const locationIntent =
      mode === 'semantic' && queryNorm ? extractLocationIntent(queryNorm.normalizedQuery) : null;

    let companyIntent: ExtractedCompanyIntent | null = null;
    if (mode === 'semantic' && queryNorm) {
      const registeredCompanies = await db
        .select({
          id: companies.id,
          name: companies.name,
          normalizedName: companies.normalizedName,
        })
        .from(companies);
      const companySearchBase = locationIntent?.queryWithoutLocation || queryNorm.normalizedQuery;
      const extracted = extractCompanyIntent(companySearchBase, registeredCompanies);
      if (extracted.matchedCompanyIds.length > 0) {
        companyIntent = extracted;
      }
    }

    const effectiveQuery = companyIntent
      ? companyIntent.queryWithoutCompany
      : locationIntent
        ? locationIntent.queryWithoutLocation || queryNorm!.normalizedQuery
        : queryNorm?.normalizedQuery ?? '';
    const isCompanyOnlyQuery = Boolean(companyIntent?.isCompanyOnly);
    const queryHasTerms =
      hasQuery && !isCompanyOnlyQuery ? hasMeaningfulSearchTerms(effectiveQuery) : false;

    const conditions: SQL[] = [eq(jobs.status, 'open')];

    if (companyIntent && companyIntent.matchedCompanyIds.length > 0) {
      conditions.push(inArray(jobs.companyId, companyIntent.matchedCompanyIds));
    }

    if (q && mode === 'keyword') {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(jobs.title, pattern),
          ilike(jobs.description, pattern),
          ilike(companies.name, pattern),
          sql`array_to_string(${jobs.skillsRequired}, ' ') ILIKE ${pattern}`,
        )!,
      );
    }

    const effectiveLocationFilter =
      location || (mode === 'semantic' ? locationIntent?.mandatoryLocation ?? '' : '');
    if (effectiveLocationFilter) {
      const locCond = buildLocationSqlCondition(jobs.location, effectiveLocationFilter);
      if (locCond) {
        conditions.push(locCond);
      }
    }
    if (workMode) {
      conditions.push(eq(jobs.workMode, workMode));
    }
    if (employmentType) {
      conditions.push(eq(jobs.employmentType, employmentType));
    }
    if (skill) {
      const variants = getSkillFilterVariants(skill);
      const exactAliasSql = sql.join(
        variants.map((v) => sql`${v}`),
        sql`, `,
      );
      conditions.push(
        sql`EXISTS (SELECT 1 FROM unnest(${jobs.skillsRequired}) AS s WHERE s ILIKE ${`%${skill}%`} OR lower(btrim(s)) IN (${exactAliasSql}))`,
      );
    }
    if (minExp !== undefined) {
      conditions.push(
        or(sql`${jobs.experienceMaxYears} IS NULL`, gte(jobs.experienceMaxYears, minExp))!,
      );
    }
    if (maxExp !== undefined) {
      conditions.push(lte(jobs.experienceMinYears, maxExp));
    }

    const whereClause = and(...conditions);
    const offset = (page - 1) * limit;

    if (mode === 'semantic') {
      let candProfile: {
        location: string;
        summary: string;
        skills: string[];
        experience: typeof candidateProfiles.$inferSelect.experience;
        education: typeof candidateProfiles.$inferSelect.education;
        embedding: number[] | null;
        embeddingStatus: typeof candidateProfiles.$inferSelect.embeddingStatus;
        embeddingModel: string | null;
      } | null = null;

      if (!hasQuery || (!queryHasTerms && !isCompanyOnlyQuery)) {
        if (req.user!.role === 'candidate') {
          const [prof] = await db
            .select({
              location: candidateProfiles.location,
              summary: candidateProfiles.summary,
              skills: candidateProfiles.skills,
              experience: candidateProfiles.experience,
              education: candidateProfiles.education,
              embedding: candidateProfiles.embedding,
              embeddingHash: candidateProfiles.embeddingHash,
              embeddingStatus: candidateProfiles.embeddingStatus,
              embeddingModel: candidateProfiles.embeddingModel,
            })
            .from(candidateProfiles)
            .where(eq(candidateProfiles.userId, req.user!.userId))
            .limit(1);
          if (prof) {
            const freshCand = await resolveFreshCandidateEmbedding({
              userId: req.user!.userId,
              location: prof.location,
              summary: prof.summary,
              skills: prof.skills,
              experience: prof.experience,
              education: prof.education,
              embedding: prof.embedding,
              embeddingHash: prof.embeddingHash,
              embeddingStatus: prof.embeddingStatus,
              embeddingModel: prof.embeddingModel,
            });
            candProfile = {
              location: prof.location,
              summary: prof.summary,
              skills: prof.skills,
              experience: prof.experience,
              education: prof.education,
              embedding: freshCand.embedding,
              embeddingStatus: freshCand.embeddingStatus,
              embeddingModel: freshCand.embeddingModel,
            };
          }
        }
      }

      let queryEmbedding: number[] | null = null;
      let queryModel: string | null = null;
      if (hasQuery && queryHasTerms && effectiveQuery.length > 0) {
        const provider = getActiveEmbeddingProvider();
        if (provider) {
          try {
            queryEmbedding = await provider.embedText(effectiveQuery, 'RETRIEVAL_QUERY');
            queryModel = provider.modelName;
          } catch {
            queryEmbedding = null;
          }
        }
      }

      const refVector =
        hasQuery && queryHasTerms ? queryEmbedding : candProfile?.embedding ?? null;
      const refModel =
        hasQuery && queryHasTerms ? queryModel : candProfile?.embeddingModel ?? null;

      const jobSimilaritySql = buildExactCosineSimilaritySql(
        jobs.embedding,
        jobs.embeddingStatus,
        jobs.embeddingModel,
        isCompanyOnlyQuery ? null : refVector,
        isCompanyOnlyQuery ? null : refModel,
      );

      const openRows = await db
        .select({
          id: jobs.id,
          title: jobs.title,
          description: jobs.description,
          location: jobs.location,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          experienceMinYears: jobs.experienceMinYears,
          experienceMaxYears: jobs.experienceMaxYears,
          salaryMin: jobs.salaryMin,
          salaryMax: jobs.salaryMax,
          salaryCurrency: jobs.salaryCurrency,
          skillsRequired: jobs.skillsRequired,
          totalVacancies: jobs.totalVacancies,
          status: jobs.status,
          publishedAt: jobs.publishedAt,
          createdAt: jobs.createdAt,
          hasEmbedding: sql<boolean>`${jobs.embedding} IS NOT NULL`,
          embeddingHash: jobs.embeddingHash,
          embeddingStatus: jobs.embeddingStatus,
          embeddingModel: jobs.embeddingModel,
          semanticSimilarity: jobSimilaritySql,
          company: {
            id: companies.id,
            name: companies.name,
            slug: companies.slug,
            industry: companies.industry,
            logoUrl: companies.logoUrl,
            headquarters: companies.headquarters,
            isVerified: companies.isVerified,
          },
        })
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(whereClause)
        .orderBy(desc(jobs.publishedAt), desc(jobs.createdAt));

      const evaluated = await Promise.all(
        openRows.map(async (row) => {
          const {
            hasEmbedding,
            embeddingHash,
            embeddingStatus,
            embeddingModel,
            semanticSimilarity,
            ...publicJob
          } = row;
          const fresh = await resolveFreshJobScalarEmbedding({
            id: row.id,
            title: row.title,
            companyName: row.company.name,
            description: row.description,
            skillsRequired: row.skillsRequired,
            workMode: row.workMode,
            employmentType: row.employmentType,
            location: row.location,
            experienceMinYears: row.experienceMinYears,
            experienceMaxYears: row.experienceMaxYears,
            industry: row.company.industry,
            hasEmbedding,
            embeddingHash,
            embeddingStatus,
            embeddingModel,
          });

          if (isCompanyOnlyQuery && companyIntent) {
            const { isRelevant: _ignored, ...match } = scoreJobForQuery(
              companyIntent.matchedPhrase ?? row.company.name,
              {
                title: row.title,
                companyName: row.company.name,
                description: row.description,
                skillsRequired: row.skillsRequired,
                workMode: row.workMode,
                employmentType: row.employmentType,
                location: row.location,
                experienceMinYears: row.experienceMinYears,
                experienceMaxYears: row.experienceMaxYears,
                industry: row.company.industry,
                embedding: null,
                embeddingStatus: fresh.embeddingStatus,
                embeddingModel: fresh.embeddingModel,
              },
              null,
              { preferredLocation: locationIntent?.preferredLocation ?? null },
            );
            return {
              job: { ...publicJob, match },
              isRelevant: true,
            };
          }

          if (hasQuery && queryHasTerms) {
            const canUseQuerySem =
              queryEmbedding !== null &&
              fresh.isFreshReady &&
              fresh.embeddingModel === queryModel;
            const sim = canUseQuerySem
              ? normalizeSqlCosineSimilarity(semanticSimilarity)
              : null;
            const { isRelevant, ...match } = scoreJobForQuery(
              effectiveQuery,
              {
                title: row.title,
                companyName: row.company.name,
                description: row.description,
                skillsRequired: row.skillsRequired,
                workMode: row.workMode,
                employmentType: row.employmentType,
                location: row.location,
                experienceMinYears: row.experienceMinYears,
                experienceMaxYears: row.experienceMaxYears,
                industry: row.company.industry,
                embedding: null,
                embeddingStatus: fresh.embeddingStatus,
                embeddingModel: fresh.embeddingModel,
              },
              sim,
              { preferredLocation: locationIntent?.preferredLocation ?? null },
            );

            return {
              job: { ...publicJob, match },
              isRelevant,
            };
          }

          const canUseCandSem =
            candProfile?.embedding !== null &&
            candProfile?.embedding !== undefined &&
            fresh.isFreshReady &&
            fresh.embeddingModel === candProfile.embeddingModel;
          const candJobSim = canUseCandSem
            ? normalizeSqlCosineSimilarity(semanticSimilarity)
            : null;

          const match: MatchExplanation = scoreCandidateForJob(
            {
              title: row.title,
              companyName: row.company.name,
              description: row.description,
              skillsRequired: row.skillsRequired,
              workMode: row.workMode,
              employmentType: row.employmentType,
              location: row.location,
              experienceMinYears: row.experienceMinYears,
              experienceMaxYears: row.experienceMaxYears,
              industry: row.company.industry,
              embedding: null,
              embeddingStatus: fresh.embeddingStatus,
              embeddingModel: fresh.embeddingModel,
            },
            candProfile ?? {
              location: '',
              summary: '',
              skills: [],
              experience: [],
              education: [],
            },
            candJobSim,
          );

          if (hasQuery && !queryHasTerms && locationIntent?.mandatoryLocation) {
            match.evidence.push(`Location match: ${row.location}`);
          } else if (hasQuery && !queryHasTerms && locationIntent?.preferredLocation) {
            const { isRelevant: _ir, ...prefMatch } = scoreJobForQuery(
              effectiveQuery,
              {
                title: row.title,
                companyName: row.company.name,
                description: row.description,
                skillsRequired: row.skillsRequired,
                workMode: row.workMode,
                employmentType: row.employmentType,
                location: row.location,
                experienceMinYears: row.experienceMinYears,
                experienceMaxYears: row.experienceMaxYears,
                industry: row.company.industry,
                embedding: null,
                embeddingStatus: fresh.embeddingStatus,
                embeddingModel: fresh.embeddingModel,
              },
              null,
              { preferredLocation: locationIntent.preferredLocation },
            );
            return {
              job: { ...publicJob, match: prefMatch },
              isRelevant: true,
            };
          }

          return {
            job: { ...publicJob, match },
            isRelevant: true,
          };
        }),
      );

      const ranked = evaluated
        .filter((entry) => entry.isRelevant)
        .map((entry) => entry.job)
        .sort(
          (a, b) =>
            b.match.matchScore - a.match.matchScore ||
            (b.match.semanticScore ?? 0) - (a.match.semanticScore ?? 0) ||
            b.match.skillScore - a.match.skillScore,
        );

      const total = ranked.length;
      res.status(200).json({
        success: true,
        data: {
          jobs: ranked.slice(offset, offset + limit),
          query: queryNorm
            ? {
                ...queryNorm,
                normalizedQuery: effectiveQuery || companyIntent?.matchedPhrase || queryNorm.normalizedQuery,
                mandatoryLocation: locationIntent?.mandatoryLocation ?? null,
                preferredLocation: locationIntent?.preferredLocation ?? null,
                matchedCompanyNames: companyIntent?.matchedCompanyNames ?? [],
              }
            : null,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
        },
      });
      return;
    }

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(whereClause);

    const rows = await db
      .select({
        id: jobs.id,
        title: jobs.title,
        description: jobs.description,
        location: jobs.location,
        workMode: jobs.workMode,
        employmentType: jobs.employmentType,
        experienceMinYears: jobs.experienceMinYears,
        experienceMaxYears: jobs.experienceMaxYears,
        salaryMin: jobs.salaryMin,
        salaryMax: jobs.salaryMax,
        salaryCurrency: jobs.salaryCurrency,
        skillsRequired: jobs.skillsRequired,
        totalVacancies: jobs.totalVacancies,
        status: jobs.status,
        publishedAt: jobs.publishedAt,
        createdAt: jobs.createdAt,
        company: {
          id: companies.id,
          name: companies.name,
          slug: companies.slug,
          industry: companies.industry,
          logoUrl: companies.logoUrl,
          headquarters: companies.headquarters,
          isVerified: companies.isVerified,
        },
      })
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(whereClause)
      .orderBy(desc(jobs.publishedAt), desc(jobs.createdAt))
      .limit(limit)
      .offset(offset);

    res.status(200).json({
      success: true,
      data: {
        jobs: rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

// Authenticated: get single job detail
jobsRouter.get('/:jobId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const idCheck = uuidSchema.safeParse(req.params.jobId);
    if (!idCheck.success) {
      throw new AppError('Invalid job ID.', 400, 'VALIDATION_ERROR');
    }

    const jobId = idCheck.data;
    const db = getDb();

    const [row] = await db
      .select({
        id: jobs.id,
        companyId: jobs.companyId,
        title: jobs.title,
        description: jobs.description,
        location: jobs.location,
        workMode: jobs.workMode,
        employmentType: jobs.employmentType,
        experienceMinYears: jobs.experienceMinYears,
        experienceMaxYears: jobs.experienceMaxYears,
        salaryMin: jobs.salaryMin,
        salaryMax: jobs.salaryMax,
        salaryCurrency: jobs.salaryCurrency,
        skillsRequired: jobs.skillsRequired,
        totalVacancies: jobs.totalVacancies,
        status: jobs.status,
        publishedAt: jobs.publishedAt,
        closedAt: jobs.closedAt,
        createdAt: jobs.createdAt,
        company: {
          id: companies.id,
          name: companies.name,
          slug: companies.slug,
          industry: companies.industry,
          description: companies.description,
          websiteUrl: companies.websiteUrl,
          linkedinUrl: companies.linkedinUrl,
          logoUrl: companies.logoUrl,
          headquarters: companies.headquarters,
          isVerified: companies.isVerified,
        },
      })
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(eq(jobs.id, jobId))
      .limit(1);

    if (!row) {
      throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
    }

    let hasApplied = false;
    if (req.user?.role === 'candidate') {
      const [existingApp] = await db
        .select({ id: applications.id })
        .from(applications)
        .where(and(eq(applications.jobId, jobId), eq(applications.candidateUserId, req.user.userId)))
        .limit(1);
      hasApplied = Boolean(existingApp);
    }

    if (row.status !== 'open') {
      if (req.user?.role === 'candidate') {
        if (!hasApplied) {
          throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
        }
      } else if (req.user?.role === 'recruiter') {
        const [member] = await db
          .select({ id: companyMembers.id })
          .from(companyMembers)
          .where(
            and(
              eq(companyMembers.companyId, row.companyId),
              eq(companyMembers.userId, req.user.userId),
              eq(companyMembers.status, 'active'),
            ),
          )
          .limit(1);

        if (!member) {
          throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
        }
      } else {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }
    }

    res.status(200).json({
      success: true,
      data: {
        job: row,
        hasApplied,
      },
    });
  } catch (err) {
    next(err);
  }
});
