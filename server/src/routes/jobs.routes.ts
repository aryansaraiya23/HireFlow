import { and, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  applications,
  candidateProfiles,
  companies,
  companyMembers,
  jobs,
  users,
} from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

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
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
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
        .select({ id: jobs.id, companyId: jobs.companyId, status: jobs.status })
        .from(jobs)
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
          updatedAt: new Date(),
        })
        .where(and(eq(jobs.id, jobId), eq(jobs.companyId, membership.companyId)))
        .returning();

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
            'Cannot permanently delete a job with existing applications. Close or archive it instead.',
            409,
            'JOB_HAS_APPLICATIONS',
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

// Recruiter: view applicants for a job belonging to their active company
jobsRouter.get(
  '/:jobId/applications',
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

      const [job] = await db
        .select({ id: jobs.id, companyId: jobs.companyId, title: jobs.title, status: jobs.status })
        .from(jobs)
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

      const applicantRows = await db
        .select({
          applicationId: applications.id,
          status: applications.status,
          version: applications.version,
          coverNote: applications.coverNote,
          resumeUrlSnapshot: applications.resumeUrlSnapshot,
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
        })
        .from(applications)
        .innerJoin(users, eq(applications.candidateUserId, users.id))
        .leftJoin(candidateProfiles, eq(users.id, candidateProfiles.userId))
        .where(eq(applications.jobId, jobId))
        .orderBy(desc(applications.appliedAt));

      res.status(200).json({
        success: true,
        data: {
          job: { id: job.id, title: job.title, status: job.status },
          applications: applicantRows,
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

    const { q, location, workMode, employmentType, skill, minExp, maxExp, page, limit } =
      parsed.data;
    const db = getDb();

    const conditions: SQL[] = [eq(jobs.status, 'open')];

    if (q) {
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

    if (location) {
      conditions.push(ilike(jobs.location, `%${location}%`));
    }
    if (workMode) {
      conditions.push(eq(jobs.workMode, workMode));
    }
    if (employmentType) {
      conditions.push(eq(jobs.employmentType, employmentType));
    }
    if (skill) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM unnest(${jobs.skillsRequired}) AS s WHERE s ILIKE ${`%${skill}%`})`,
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

    if (row.status !== 'open') {
      if (req.user?.role !== 'recruiter') {
        throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
      }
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
