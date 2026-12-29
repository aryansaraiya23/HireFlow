import { and, desc, eq, gte, inArray, isNull, lte, type SQL } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  applications,
  candidateProfiles,
  companies,
  companyMembers,
  jobInvitations,
  jobs,
  notifications,
  users,
} from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { emitToUser } from '../socket.js';

export const invitationsRouter = Router();

invitationsRouter.use(requireAuth);

export const INVITATION_EXPIRY_DAYS = 30;
export const INVITATION_COOLDOWN_DAYS = 7;

const uuidSchema = z.string().uuid('Invalid identifier.');

const createInvitationSchema = z.object({
  jobId: z.string().uuid('Invalid job ID.'),
  candidateUserId: z.string().uuid('Invalid candidate user ID.'),
  message: z
    .string()
    .trim()
    .max(1000, 'Invitation message must be 1000 characters or fewer.')
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

const respondInvitationSchema = z.object({
  action: z.enum(['accept', 'decline']),
});

const companyInvitationsQuerySchema = z.object({
  jobId: z.string().uuid('Invalid job ID.').optional(),
  status: z.enum(['pending', 'accepted', 'declined', 'expired']).optional(),
});

function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code === '23505' || record.cause?.code === '23505';
}

async function getActiveCompanyMembership(userId: string) {
  const db = getDb();
  const [membership] = await db
    .select({
      id: companyMembers.id,
      companyId: companyMembers.companyId,
      role: companyMembers.role,
    })
    .from(companyMembers)
    .where(and(eq(companyMembers.userId, userId), eq(companyMembers.status, 'active')))
    .limit(1);

  if (!membership) {
    throw new AppError(
      'An active company membership is required to manage job invitations.',
      403,
      'FORBIDDEN',
    );
  }
  return membership;
}

// Recruiter: invite an eligible candidate to apply for an open company job
invitationsRouter.post(
  '/',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = createInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid invitation input.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const { jobId, candidateUserId, message } = parsed.data;
      const recruiterId = req.user!.userId;
      const membership = await getActiveCompanyMembership(recruiterId);
      const db = getDb();

      const txResult = await db.transaction(async (tx) => {
        // Lock only the jobs row first to serialize cleanly against job closure and deletion
        const [jobRow] = await tx
          .select({
            id: jobs.id,
            title: jobs.title,
            companyId: jobs.companyId,
            status: jobs.status,
          })
          .from(jobs)
          .where(eq(jobs.id, jobId))
          .for('update');

        if (!jobRow) {
          throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
        }
        if (jobRow.companyId !== membership.companyId) {
          throw new AppError(
            'You can only send invitations for jobs belonging to your active company.',
            403,
            'FORBIDDEN',
          );
        }
        if (jobRow.status !== 'open') {
          throw new AppError(
            'Invitations can only be sent for open job postings.',
            409,
            'JOB_NOT_OPEN',
          );
        }

        const [companyRow] = await tx
          .select({ name: companies.name })
          .from(companies)
          .where(eq(companies.id, jobRow.companyId))
          .limit(1);
        const companyName = companyRow?.name ?? 'A company';

        const [candRow] = await tx
          .select({
            id: users.id,
            role: users.role,
            deletedAt: users.deletedAt,
            availability: candidateProfiles.availability,
            isDiscoverable: candidateProfiles.isDiscoverable,
            allowInvitations: candidateProfiles.allowInvitations,
          })
          .from(users)
          .leftJoin(candidateProfiles, eq(users.id, candidateProfiles.userId))
          .where(eq(users.id, candidateUserId))
          .limit(1);

        if (!candRow || candRow.deletedAt !== null || candRow.role !== 'candidate') {
          throw new AppError('Candidate not found.', 404, 'CANDIDATE_NOT_FOUND');
        }

        if (
          !candRow.isDiscoverable ||
          !candRow.allowInvitations ||
          candRow.availability === 'not_looking'
        ) {
          throw new AppError(
            'This candidate is not currently accepting discovery or job invitations.',
            403,
            'CANDIDATE_NOT_INVITABLE',
          );
        }

        const [existingApp] = await tx
          .select({ id: applications.id })
          .from(applications)
          .where(
            and(
              eq(applications.jobId, jobId),
              eq(applications.candidateUserId, candidateUserId),
            ),
          )
          .limit(1);

        if (existingApp) {
          throw new AppError(
            'This candidate has already applied to this job.',
            409,
            'ALREADY_APPLIED',
          );
        }

        const now = new Date();
        // Auto-expire any stale pending invitation past expiresAt so index & cooldown stay accurate
        await tx
          .update(jobInvitations)
          .set({ status: 'expired', updatedAt: now })
          .where(
            and(
              eq(jobInvitations.jobId, jobId),
              eq(jobInvitations.candidateUserId, candidateUserId),
              eq(jobInvitations.status, 'pending'),
              lte(jobInvitations.expiresAt, now),
            ),
          );

        const cooldownCutoff = new Date(
          now.getTime() - INVITATION_COOLDOWN_DAYS * 24 * 60 * 60 * 1000,
        );
        const [recentDeclineOrExpiry] = await tx
          .select({ id: jobInvitations.id })
          .from(jobInvitations)
          .where(
            and(
              eq(jobInvitations.jobId, jobId),
              eq(jobInvitations.candidateUserId, candidateUserId),
              inArray(jobInvitations.status, ['declined', 'expired']),
              gte(jobInvitations.updatedAt, cooldownCutoff),
            ),
          )
          .limit(1);

        if (recentDeclineOrExpiry) {
          throw new AppError(
            `Please wait ${INVITATION_COOLDOWN_DAYS} days before re-inviting this candidate to the same job.`,
            429,
            'INVITATION_COOLDOWN',
          );
        }

        const expiresAt = new Date(
          now.getTime() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
        );

        const [inserted] = await tx
          .insert(jobInvitations)
          .values({
            jobId,
            companyId: membership.companyId,
            candidateUserId,
            invitedByUserId: recruiterId,
            message,
            status: 'pending',
            expiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        const [notification] = await tx
          .insert(notifications)
          .values({
            userId: candidateUserId,
            type: 'job_invitation',
            title: `Job Invitation: ${jobRow.title}`,
            body: `${companyName} invited you to apply for ${jobRow.title}.`,
            linkPath: '/candidate/invitations',
            referenceId: inserted.id,
          })
          .returning();

        return { invitation: inserted, notification };
      });

      emitToUser(candidateUserId, 'notification:new', {
        notification: txResult.notification,
      });

      res.status(201).json({
        success: true,
        data: {
          invitation: txResult.invitation,
        },
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        next(
          new AppError(
            'A pending invitation already exists for this candidate and job.',
            409,
            'INVITATION_ALREADY_PENDING',
          ),
        );
        return;
      }
      next(err);
    }
  },
);

// Candidate: list own job invitations (marks overdue pending invitations as expired)
invitationsRouter.get(
  '/me',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const candidateUserId = req.user!.userId;
      const db = getDb();
      const now = new Date();

      await db
        .update(jobInvitations)
        .set({ status: 'expired', updatedAt: now })
        .where(
          and(
            eq(jobInvitations.candidateUserId, candidateUserId),
            eq(jobInvitations.status, 'pending'),
            lte(jobInvitations.expiresAt, now),
          ),
        );

      const rows = await db
        .select({
          id: jobInvitations.id,
          status: jobInvitations.status,
          message: jobInvitations.message,
          respondedAt: jobInvitations.respondedAt,
          expiresAt: jobInvitations.expiresAt,
          createdAt: jobInvitations.createdAt,
          updatedAt: jobInvitations.updatedAt,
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
          invitedByName: users.fullName,
        })
        .from(jobInvitations)
        .innerJoin(jobs, eq(jobInvitations.jobId, jobs.id))
        .innerJoin(companies, eq(jobInvitations.companyId, companies.id))
        .leftJoin(users, eq(jobInvitations.invitedByUserId, users.id))
        .where(eq(jobInvitations.candidateUserId, candidateUserId))
        .orderBy(desc(jobInvitations.createdAt));

      res.status(200).json({
        success: true,
        data: {
          invitations: rows.map(({ invitedByName, ...rest }) => ({
            ...rest,
            invitedBy: invitedByName ? { fullName: invitedByName } : null,
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Recruiter: list invitations sent by active company
invitationsRouter.get(
  '/company',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = companyInvitationsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid query parameters.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const membership = await getActiveCompanyMembership(req.user!.userId);
      const { jobId, status } = parsed.data;
      const db = getDb();
      const now = new Date();

      await db
        .update(jobInvitations)
        .set({ status: 'expired', updatedAt: now })
        .where(
          and(
            eq(jobInvitations.companyId, membership.companyId),
            eq(jobInvitations.status, 'pending'),
            lte(jobInvitations.expiresAt, now),
          ),
        );

      const conditions: SQL[] = [
        eq(jobInvitations.companyId, membership.companyId),
        isNull(users.deletedAt),
      ];
      if (jobId) {
        conditions.push(eq(jobInvitations.jobId, jobId));
      }
      if (status) {
        conditions.push(eq(jobInvitations.status, status));
      }

      const rows = await db
        .select({
          id: jobInvitations.id,
          status: jobInvitations.status,
          message: jobInvitations.message,
          respondedAt: jobInvitations.respondedAt,
          expiresAt: jobInvitations.expiresAt,
          createdAt: jobInvitations.createdAt,
          updatedAt: jobInvitations.updatedAt,
          job: {
            id: jobs.id,
            title: jobs.title,
            status: jobs.status,
          },
          candidate: {
            userId: users.id,
            fullName: users.fullName,
          },
        })
        .from(jobInvitations)
        .innerJoin(jobs, eq(jobInvitations.jobId, jobs.id))
        .innerJoin(users, eq(jobInvitations.candidateUserId, users.id))
        .where(and(...conditions))
        .orderBy(desc(jobInvitations.createdAt));

      res.status(200).json({
        success: true,
        data: { invitations: rows },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Candidate: accept or decline a pending invitation (NEVER auto-creates an application)
invitationsRouter.patch(
  '/:invitationId/respond',
  requireRole('candidate'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.invitationId);
      if (!idCheck.success) {
        throw new AppError('Invalid invitation ID.', 400, 'VALIDATION_ERROR');
      }

      const parsed = respondInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid response action.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const invitationId = idCheck.data;
      const candidateUserId = req.user!.userId;
      const { action } = parsed.data;
      const db = getDb();

      const outcome = await db.transaction(async (tx) => {
        // Resolve jobId before locking so lock order stays strictly jobs -> job_invitations (deadlock-free)
        const [invRef] = await tx
          .select({ jobId: jobInvitations.jobId })
          .from(jobInvitations)
          .where(eq(jobInvitations.id, invitationId))
          .limit(1);

        if (!invRef) {
          throw new AppError('Invitation not found.', 404, 'INVITATION_NOT_FOUND');
        }

        const [lockedJob] = await tx
          .select({ id: jobs.id, status: jobs.status })
          .from(jobs)
          .where(eq(jobs.id, invRef.jobId))
          .for('share');

        const [locked] = await tx
          .select()
          .from(jobInvitations)
          .where(eq(jobInvitations.id, invitationId))
          .for('update');

        if (!locked) {
          throw new AppError('Invitation not found.', 404, 'INVITATION_NOT_FOUND');
        }
        if (locked.candidateUserId !== candidateUserId) {
          throw new AppError(
            'You do not have permission to respond to this invitation.',
            403,
            'FORBIDDEN',
          );
        }

        const now = new Date();
        if (locked.status === 'pending' && locked.expiresAt <= now) {
          await tx
            .update(jobInvitations)
            .set({ status: 'expired', updatedAt: now })
            .where(eq(jobInvitations.id, invitationId));
          return { expired: true as const };
        }

        if (locked.status !== 'pending') {
          throw new AppError(
            `Cannot respond to an invitation with status ${locked.status}.`,
            409,
            'INVALID_INVITATION_TRANSITION',
          );
        }

        if (action === 'accept' && (!lockedJob || lockedJob.status !== 'open')) {
          throw new AppError(
            'Cannot accept an invitation while the job is closed.',
            409,
            'JOB_NOT_OPEN',
          );
        }

        const nextStatus = action === 'accept' ? 'accepted' : 'declined';
        const [updated] = await tx
          .update(jobInvitations)
          .set({
            status: nextStatus,
            respondedAt: now,
            updatedAt: now,
          })
          .where(eq(jobInvitations.id, invitationId))
          .returning();

        let notification: typeof notifications.$inferSelect | null = null;
        if (locked.invitedByUserId) {
          const [jobRow] = await tx
            .select({ id: jobs.id, title: jobs.title })
            .from(jobs)
            .where(eq(jobs.id, locked.jobId))
            .limit(1);
          const [candRow] = await tx
            .select({ fullName: users.fullName })
            .from(users)
            .where(eq(users.id, candidateUserId))
            .limit(1);

          if (jobRow) {
            const [notif] = await tx
              .insert(notifications)
              .values({
                userId: locked.invitedByUserId,
                type: 'job_invitation',
                title: `Invitation ${nextStatus === 'accepted' ? 'Accepted' : 'Declined'}: ${jobRow.title}`,
                body: `${candRow?.fullName ?? 'Candidate'} ${nextStatus} your invitation for ${jobRow.title}.`,
                linkPath: `/recruiter/jobs/${jobRow.id}/applicants`,
                referenceId: invitationId,
              })
              .returning();
            notification = notif;
          }
        }

        return { expired: false as const, invitation: updated, notification };
      });

      if (outcome.expired) {
        throw new AppError('This job invitation has expired.', 409, 'INVITATION_EXPIRED');
      }

      if (outcome.notification) {
        emitToUser(outcome.notification.userId, 'notification:new', {
          notification: outcome.notification,
        });
      }

      res.status(200).json({
        success: true,
        data: {
          invitation: outcome.invitation,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
