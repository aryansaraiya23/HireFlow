import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { jobInvitations, jobs, notifications, type JobStatus } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

const uuidSchema = z.string().uuid('Invalid notification ID.');

const listQuerySchema = z.object({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// List authenticated user's notifications with pagination and unread count
notificationsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid query parameters.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const { unreadOnly, page, limit } = parsed.data;
    const userId = req.user!.userId;
    const db = getDb();
    const offset = (page - 1) * limit;

    const conditions = [eq(notifications.userId, userId)];
    if (unreadOnly) {
      conditions.push(eq(notifications.isRead, false));
    }

    const whereClause = and(...conditions);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(notifications)
      .where(whereClause);

    const [{ unreadCount }] = await db
      .select({ unreadCount: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));

    const rows = await db
      .select()
      .from(notifications)
      .where(whereClause)
      .orderBy(desc(notifications.createdAt))
      .limit(limit)
      .offset(offset);

    const invitationIds = rows
      .filter((r) => r.type === 'job_invitation' && r.referenceId !== null)
      .map((r) => r.referenceId as string);

    const jobStatusByInvitationId = new Map<string, JobStatus>();
    if (invitationIds.length > 0) {
      const invRows = await db
        .select({
          invitationId: jobInvitations.id,
          jobStatus: jobs.status,
        })
        .from(jobInvitations)
        .innerJoin(jobs, eq(jobInvitations.jobId, jobs.id))
        .where(
          and(
            inArray(jobInvitations.id, invitationIds),
            or(
              eq(jobInvitations.candidateUserId, userId),
              eq(jobInvitations.invitedByUserId, userId),
            ),
          ),
        );

      for (const inv of invRows) {
        jobStatusByInvitationId.set(inv.invitationId, inv.jobStatus);
      }
    }

    const enrichedRows = rows.map((row) => {
      if (row.type === 'job_invitation' && row.referenceId) {
        const jobStatus = jobStatusByInvitationId.get(row.referenceId);
        if (jobStatus) {
          return { ...row, jobStatus };
        }
      }
      return row;
    });

    res.status(200).json({
      success: true,
      data: {
        notifications: enrichedRows,
        unreadCount,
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

// Mark all unread notifications for the authenticated user as read
notificationsRouter.patch('/read-all', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();
    const now = new Date();

    const updated = await db
      .update(notifications)
      .set({ isRead: true, readAt: now })
      .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)))
      .returning({ id: notifications.id });

    res.status(200).json({
      success: true,
      data: {
        markedCount: updated.length,
        unreadCount: 0,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Mark a single notification as read (ownership-enforced)
notificationsRouter.patch(
  '/:notificationId/read',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.notificationId);
      if (!idCheck.success) {
        throw new AppError('Invalid notification ID.', 400, 'VALIDATION_ERROR');
      }

      const notificationId = idCheck.data;
      const userId = req.user!.userId;
      const db = getDb();
      const now = new Date();

      const [updated] = await db
        .update(notifications)
        .set({ isRead: true, readAt: now })
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
        .returning();

      if (!updated) {
        const [existing] = await db
          .select({ id: notifications.id, userId: notifications.userId })
          .from(notifications)
          .where(eq(notifications.id, notificationId))
          .limit(1);

        if (!existing) {
          throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
        }
        throw new AppError('You do not have permission to modify this notification.', 403, 'FORBIDDEN');
      }

      const [{ unreadCount }] = await db
        .select({ unreadCount: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));

      res.status(200).json({
        success: true,
        data: {
          notification: updated,
          unreadCount,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Hard-delete all notifications for the authenticated user
notificationsRouter.delete('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();

    const deleted = await db
      .delete(notifications)
      .where(eq(notifications.userId, userId))
      .returning({ id: notifications.id });

    res.status(200).json({
      success: true,
      data: {
        deletedCount: deleted.length,
        unreadCount: 0,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Hard-delete a single notification (ownership-enforced)
notificationsRouter.delete(
  '/:notificationId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.notificationId);
      if (!idCheck.success) {
        throw new AppError('Invalid notification ID.', 400, 'VALIDATION_ERROR');
      }

      const notificationId = idCheck.data;
      const userId = req.user!.userId;
      const db = getDb();

      const [deleted] = await db
        .delete(notifications)
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
        .returning({ id: notifications.id });

      if (!deleted) {
        const [existing] = await db
          .select({ id: notifications.id })
          .from(notifications)
          .where(eq(notifications.id, notificationId))
          .limit(1);

        if (!existing) {
          throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
        }
        throw new AppError(
          'You do not have permission to delete this notification.',
          403,
          'FORBIDDEN',
        );
      }

      const [{ unreadCount }] = await db
        .select({ unreadCount: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));

      res.status(200).json({
        success: true,
        data: {
          deletedId: deleted.id,
          unreadCount,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
