import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  applications,
  applicationStatusHistory,
  candidateProfiles,
  candidateResumes,
  companies,
  companyMembers,
  jobs,
  notifications,
  users,
  type ApplicationStatus,
} from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { acquireCandidateResumeLock } from '../services/resume.service.js';
import { emitToUser } from '../socket.js';

export const applicationsRouter = Router();

applicationsRouter.use(requireAuth);

const uuidSchema = z.string().uuid('Invalid application ID.');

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

const updateStatusSchema = z.object({
  status: z.enum(['shortlisted', 'interviewing', 'offered', 'rejected']),
  expectedVersion: z.number().int().min(1, 'expectedVersion must be a positive integer.'),
  note: z
    .string()
    .trim()
    .max(1000, 'Note must be 1000 characters or fewer.')
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

const withdrawSchema = z.object({
  expectedVersion: z.number().int().min(1, 'expectedVersion must be a positive integer.'),
  note: z
    .string()
    .trim()
    .max(1000, 'Note must be 1000 characters or fewer.')
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

const RECRUITER_TRANSITIONS: Record<ApplicationStatus, ReadonlyArray<ApplicationStatus>> = {
  applied: ['shortlisted', 'rejected'],
  shortlisted: ['interviewing', 'rejected'],
  interviewing: ['offered', 'rejected'],
  offered: [],
  rejected: [],
  withdrawn: [],
};

const WITHDRAWABLE_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'applied',
  'shortlisted',
  'interviewing',
  'offered',
]);

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  applied: 'Applied',
  shortlisted: 'Shortlisted',
  interviewing: 'Interviewing',
  offered: 'Offered',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code === '23505' || record.cause?.code === '23505';
}

// Candidate: apply to an open job (locks job row FOR UPDATE and records initial audit history)
applicationsRouter.post(
  '/',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = applySchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid application input.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const { jobId, coverNote } = parsed.data;
      const candidateUserId = req.user!.userId;
      const db = getDb();

      const txResult = await db.transaction(async (tx) => {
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
          .select({
            id: jobs.id,
            status: jobs.status,
            title: jobs.title,
            companyId: jobs.companyId,
          })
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

        // Lock candidate's resume state AFTER locking job row (deadlock-free lock order: jobs -> resume:<userId>)
        await acquireCandidateResumeLock(tx, candidateUserId);

        const [currentResumeState] = await tx
          .select({
            currentResumeVersionId: candidateProfiles.currentResumeVersionId,
          })
          .from(candidateProfiles)
          .where(eq(candidateProfiles.id, profile.id))
          .limit(1);

        const [inserted] = await tx
          .insert(applications)
          .values({
            jobId,
            candidateUserId,
            coverNote,
            resumeUrlSnapshot: profile.resumeUrl,
            resumeVersionId: currentResumeState?.currentResumeVersionId ?? null,
            status: 'applied',
          })
          .returning();

        await tx.insert(applicationStatusHistory).values({
          applicationId: inserted.id,
          previousStatus: null,
          newStatus: 'applied',
          changedByUserId: candidateUserId,
          createdAt: inserted.appliedAt,
        });

        const [candUser] = await tx
          .select({ fullName: users.fullName })
          .from(users)
          .where(eq(users.id, candidateUserId))
          .limit(1);

        const activeRecruiters = await tx
          .select({ userId: companyMembers.userId })
          .from(companyMembers)
          .where(
            and(
              eq(companyMembers.companyId, lockedJob.companyId),
              eq(companyMembers.status, 'active'),
            ),
          );

        const createdNotifications =
          activeRecruiters.length > 0
            ? await tx
                .insert(notifications)
                .values(
                  activeRecruiters.map((rec) => ({
                    userId: rec.userId,
                    type: 'application_update' as const,
                    title: `New Application: ${lockedJob.title}`,
                    body: `${candUser?.fullName ?? 'A candidate'} applied for ${lockedJob.title}.`,
                    linkPath: `/recruiter/jobs/${lockedJob.id}/applicants`,
                    referenceId: inserted.id,
                  })),
                )
                .returning()
            : [];

        return { application: inserted, notifications: createdNotifications };
      });

      for (const notification of txResult.notifications) {
        emitToUser(notification.userId, 'notification:new', { notification });
      }

      res.status(201).json({
        success: true,
        data: {
          application: txResult.application,
        },
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        next(new AppError('You have already applied to this job.', 409, 'ALREADY_APPLIED'));
        return;
      }
      next(err);
    }
  },
);

// Candidate: view only their own submitted applications
applicationsRouter.get(
  '/me',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const candidateUserId = req.user!.userId;
      const db = getDb();

      const rows = await db
        .select({
          id: applications.id,
          jobId: applications.jobId,
          status: applications.status,
          version: applications.version,
          coverNote: applications.coverNote,
          resumeUrlSnapshot: applications.resumeUrlSnapshot,
          uploadedResumeId: candidateResumes.id,
          uploadedResumeFilename: candidateResumes.originalFilename,
          uploadedResumeSizeBytes: candidateResumes.sizeBytes,
          uploadedResumeCreatedAt: candidateResumes.createdAt,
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
        .leftJoin(
          candidateResumes,
          and(
            eq(candidateResumes.id, applications.resumeVersionId),
            eq(candidateResumes.candidateUserId, applications.candidateUserId),
          ),
        )
        .where(eq(applications.candidateUserId, candidateUserId))
        .orderBy(desc(applications.appliedAt));

      const formatted = rows.map(
        ({
          uploadedResumeId,
          uploadedResumeFilename,
          uploadedResumeSizeBytes,
          uploadedResumeCreatedAt,
          ...rest
        }) => ({
          ...rest,
          uploadedResume:
            uploadedResumeId && uploadedResumeFilename && uploadedResumeSizeBytes && uploadedResumeCreatedAt
              ? {
                  id: uploadedResumeId,
                  originalFilename: uploadedResumeFilename,
                  sizeBytes: uploadedResumeSizeBytes,
                  createdAt: uploadedResumeCreatedAt,
                }
              : null,
        }),
      );

      res.status(200).json({
        success: true,
        data: {
          applications: formatted,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: update application pipeline status (active company member, optimistic locking + FOR UPDATE)
applicationsRouter.patch(
  '/:applicationId/status',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.applicationId);
      if (!idCheck.success) {
        throw new AppError('Invalid application ID.', 400, 'VALIDATION_ERROR');
      }

      const parsed = updateStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid status update payload.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const applicationId = idCheck.data;
      const recruiterId = req.user!.userId;
      const { status: newStatus, expectedVersion, note } = parsed.data;
      const db = getDb();

      const txResult = await db.transaction(async (tx) => {
        // Revalidate active company membership inside transaction
        const [membership] = await tx
          .select({ companyId: companyMembers.companyId })
          .from(companyMembers)
          .where(and(eq(companyMembers.userId, recruiterId), eq(companyMembers.status, 'active')))
          .limit(1);

        if (!membership) {
          throw new AppError(
            'An active company membership is required to update application status.',
            403,
            'FORBIDDEN',
          );
        }

        const [lockedApp] = await tx
          .select()
          .from(applications)
          .where(eq(applications.id, applicationId))
          .for('update');

        if (!lockedApp) {
          throw new AppError('Application not found.', 404, 'APPLICATION_NOT_FOUND');
        }

        const [jobRow] = await tx
          .select({
            id: jobs.id,
            title: jobs.title,
            companyId: jobs.companyId,
            companyName: companies.name,
          })
          .from(jobs)
          .innerJoin(companies, eq(jobs.companyId, companies.id))
          .where(eq(jobs.id, lockedApp.jobId))
          .limit(1);

        if (!jobRow || jobRow.companyId !== membership.companyId) {
          throw new AppError(
            'You do not have permission to update this application.',
            403,
            'FORBIDDEN',
          );
        }

        if (lockedApp.version !== expectedVersion) {
          throw new AppError(
            'This application was updated by another user. Refresh and try again.',
            409,
            'VERSION_CONFLICT',
          );
        }

        const allowedNext = RECRUITER_TRANSITIONS[lockedApp.status];
        if (!allowedNext.includes(newStatus)) {
          throw new AppError(
            `Cannot transition application from ${lockedApp.status} to ${newStatus}.`,
            409,
            'INVALID_STATUS_TRANSITION',
          );
        }

        const now = new Date();
        const [updated] = await tx
          .update(applications)
          .set({
            status: newStatus,
            version: lockedApp.version + 1,
            updatedAt: now,
          })
          .where(eq(applications.id, applicationId))
          .returning();

        const [historyEntry] = await tx
          .insert(applicationStatusHistory)
          .values({
            applicationId,
            previousStatus: lockedApp.status,
            newStatus,
            changedByUserId: recruiterId,
            note,
            createdAt: now,
          })
          .returning();

        const [notification] = await tx
          .insert(notifications)
          .values({
            userId: lockedApp.candidateUserId,
            type: 'application_update',
            title: `Application ${STATUS_LABELS[newStatus]}: ${jobRow.title}`,
            body: `Your application at ${jobRow.companyName} moved from ${STATUS_LABELS[lockedApp.status]} to ${STATUS_LABELS[newStatus]}.`,
            linkPath: '/candidate/applications',
            referenceId: applicationId,
          })
          .returning();

        return {
          application: updated,
          historyEntry,
          notification,
          candidateUserId: lockedApp.candidateUserId,
        };
      });

      // Emit real-time notification only after PostgreSQL transaction commits
      emitToUser(txResult.candidateUserId, 'notification:new', {
        notification: txResult.notification,
      });

      res.status(200).json({
        success: true,
        data: {
          application: txResult.application,
          historyEntry: txResult.historyEntry,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Candidate: withdraw own application (row-locked + optimistic locking + audit trail)
applicationsRouter.patch(
  '/:applicationId/withdraw',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.applicationId);
      if (!idCheck.success) {
        throw new AppError('Invalid application ID.', 400, 'VALIDATION_ERROR');
      }

      const parsed = withdrawSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid withdrawal request.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const applicationId = idCheck.data;
      const candidateUserId = req.user!.userId;
      const { expectedVersion, note } = parsed.data;
      const db = getDb();

      const txResult = await db.transaction(async (tx) => {
        const [lockedApp] = await tx
          .select()
          .from(applications)
          .where(eq(applications.id, applicationId))
          .for('update');

        if (!lockedApp) {
          throw new AppError('Application not found.', 404, 'APPLICATION_NOT_FOUND');
        }

        if (lockedApp.candidateUserId !== candidateUserId) {
          throw new AppError(
            'You do not have permission to withdraw this application.',
            403,
            'FORBIDDEN',
          );
        }

        if (lockedApp.version !== expectedVersion) {
          throw new AppError(
            'This application was updated recently. Refresh and try again.',
            409,
            'VERSION_CONFLICT',
          );
        }

        if (!WITHDRAWABLE_STATUSES.has(lockedApp.status)) {
          throw new AppError(
            `Cannot withdraw an application with status ${lockedApp.status}.`,
            409,
            'INVALID_STATUS_TRANSITION',
          );
        }

        const now = new Date();
        const [updated] = await tx
          .update(applications)
          .set({
            status: 'withdrawn',
            version: lockedApp.version + 1,
            updatedAt: now,
          })
          .where(eq(applications.id, applicationId))
          .returning();

        const [historyEntry] = await tx
          .insert(applicationStatusHistory)
          .values({
            applicationId,
            previousStatus: lockedApp.status,
            newStatus: 'withdrawn',
            changedByUserId: candidateUserId,
            note,
            createdAt: now,
          })
          .returning();

        const [jobRow] = await tx
          .select({ id: jobs.id, title: jobs.title, companyId: jobs.companyId })
          .from(jobs)
          .where(eq(jobs.id, lockedApp.jobId))
          .limit(1);

        const [candUser] = await tx
          .select({ fullName: users.fullName })
          .from(users)
          .where(eq(users.id, candidateUserId))
          .limit(1);

        const activeRecruiters = jobRow
          ? await tx
              .select({ userId: companyMembers.userId })
              .from(companyMembers)
              .where(
                and(
                  eq(companyMembers.companyId, jobRow.companyId),
                  eq(companyMembers.status, 'active'),
                ),
              )
          : [];

        const createdNotifications =
          jobRow && activeRecruiters.length > 0
            ? await tx
                .insert(notifications)
                .values(
                  activeRecruiters.map((rec) => ({
                    userId: rec.userId,
                    type: 'application_update' as const,
                    title: `Application Withdrawn: ${jobRow.title}`,
                    body: `${candUser?.fullName ?? 'A candidate'} withdrew their application for ${jobRow.title}.`,
                    linkPath: `/recruiter/jobs/${jobRow.id}/applicants`,
                    referenceId: applicationId,
                  })),
                )
                .returning()
            : [];

        return { application: updated, historyEntry, notifications: createdNotifications };
      });

      for (const notification of txResult.notifications) {
        emitToUser(notification.userId, 'notification:new', { notification });
      }

      res.status(200).json({
        success: true,
        data: {
          application: txResult.application,
          historyEntry: txResult.historyEntry,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Candidate (owner) or Active Recruiter (job's company): view chronological audit history
applicationsRouter.get(
  '/:applicationId/history',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.applicationId);
      if (!idCheck.success) {
        throw new AppError('Invalid application ID.', 400, 'VALIDATION_ERROR');
      }

      const applicationId = idCheck.data;
      const userId = req.user!.userId;
      const role = req.user!.role;
      const db = getDb();

      const [appRow] = await db
        .select({
          id: applications.id,
          candidateUserId: applications.candidateUserId,
          companyId: jobs.companyId,
        })
        .from(applications)
        .innerJoin(jobs, eq(applications.jobId, jobs.id))
        .where(eq(applications.id, applicationId))
        .limit(1);

      if (!appRow) {
        throw new AppError('Application not found.', 404, 'APPLICATION_NOT_FOUND');
      }

      if (role === 'candidate') {
        if (appRow.candidateUserId !== userId) {
          throw new AppError(
            'You do not have permission to view this application history.',
            403,
            'FORBIDDEN',
          );
        }
      } else {
        const [membership] = await db
          .select({ id: companyMembers.id })
          .from(companyMembers)
          .where(
            and(
              eq(companyMembers.companyId, appRow.companyId),
              eq(companyMembers.userId, userId),
              eq(companyMembers.status, 'active'),
            ),
          )
          .limit(1);

        if (!membership) {
          throw new AppError(
            'You do not have permission to view this application history.',
            403,
            'FORBIDDEN',
          );
        }
      }

      const rows = await db
        .select({
          id: applicationStatusHistory.id,
          applicationId: applicationStatusHistory.applicationId,
          previousStatus: applicationStatusHistory.previousStatus,
          newStatus: applicationStatusHistory.newStatus,
          note: applicationStatusHistory.note,
          createdAt: applicationStatusHistory.createdAt,
          actorId: users.id,
          actorName: users.fullName,
          actorRole: users.role,
        })
        .from(applicationStatusHistory)
        .leftJoin(users, eq(applicationStatusHistory.changedByUserId, users.id))
        .where(eq(applicationStatusHistory.applicationId, applicationId))
        .orderBy(asc(applicationStatusHistory.createdAt), asc(applicationStatusHistory.id));

      const history = rows.map((row) => ({
        id: row.id,
        applicationId: row.applicationId,
        previousStatus: row.previousStatus,
        newStatus: row.newStatus,
        note: row.note,
        createdAt: row.createdAt,
        changedBy: row.actorId
          ? {
              id: row.actorId,
              fullName: row.actorName ?? 'HireFlow User',
              role: row.actorRole,
            }
          : null,
      }));

      res.status(200).json({
        success: true,
        data: { history },
      });
    } catch (err) {
      next(err);
    }
  },
);
