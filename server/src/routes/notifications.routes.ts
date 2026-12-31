import { and, desc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb, type HireFlowDb } from '../db/index.js';
import { jobInvitations, jobs, notifications, type JobStatus, type UserRole } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  getInaccessibleApplicationIdsForRecruiter,
  getInaccessibleConversationIdsForRecruiter,
} from '../utils/conversationAuth.js';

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

async function buildAccessibleNotificationScope(
  db: HireFlowDb,
  user: { userId: string; role: UserRole },
): Promise<{
  baseCondition: SQL;
  inaccessibleConvIds: Set<string>;
  inaccessibleAppIds: Set<string>;
}> {
  const inaccessibleConvIds = new Set<string>();
  const inaccessibleAppIds = new Set<string>();
  if (user.role !== 'recruiter') {
    return {
      baseCondition: eq(notifications.userId, user.userId),
      inaccessibleConvIds,
      inaccessibleAppIds,
    };
  }

  const refRows = await db
    .selectDistinct({
      type: notifications.type,
      referenceId: notifications.referenceId,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, user.userId),
        inArray(notifications.type, ['new_message', 'application_update']),
        isNotNull(notifications.referenceId),
      ),
    );

  const convIds = refRows
    .filter((r) => r.type === 'new_message' && typeof r.referenceId === 'string')
    .map((r) => r.referenceId as string);
  const appIds = refRows
    .filter((r) => r.type === 'application_update' && typeof r.referenceId === 'string')
    .map((r) => r.referenceId as string);

  const [hiddenConvIds, hiddenAppIds] = await Promise.all([
    convIds.length > 0
      ? getInaccessibleConversationIdsForRecruiter(db, user.userId, convIds)
      : Promise.resolve([]),
    appIds.length > 0
      ? getInaccessibleApplicationIdsForRecruiter(db, user.userId, appIds)
      : Promise.resolve([]),
  ]);

  for (const id of hiddenConvIds) {
    inaccessibleConvIds.add(id);
  }
  for (const id of hiddenAppIds) {
    inaccessibleAppIds.add(id);
  }

  const clauses: SQL[] = [eq(notifications.userId, user.userId)];

  if (hiddenConvIds.length > 0) {
    clauses.push(
      or(
        ne(notifications.type, 'new_message'),
        isNull(notifications.referenceId),
        notInArray(notifications.referenceId, hiddenConvIds),
      )!,
    );
  }

  if (hiddenAppIds.length > 0) {
    clauses.push(
      or(
        ne(notifications.type, 'application_update'),
        isNull(notifications.referenceId),
        notInArray(notifications.referenceId, hiddenAppIds),
      )!,
    );
  }

  return {
    baseCondition: clauses.length === 1 ? clauses[0] : and(...clauses)!,
    inaccessibleConvIds,
    inaccessibleAppIds,
  };
}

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

    const { baseCondition } = await buildAccessibleNotificationScope(db, req.user!);
    const conditions: SQL[] = [baseCondition];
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
      .where(and(baseCondition, eq(notifications.isRead, false)));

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

// Mark all unread accessible notifications for the authenticated user as read
notificationsRouter.patch('/read-all', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const db = getDb();
    const now = new Date();
    const { baseCondition } = await buildAccessibleNotificationScope(db, req.user!);

    const updated = await db
      .update(notifications)
      .set({ isRead: true, readAt: now })
      .where(and(baseCondition, eq(notifications.isRead, false)))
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

// Mark a single notification as read (ownership & company-membership enforced)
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
      const { baseCondition, inaccessibleConvIds, inaccessibleAppIds } =
        await buildAccessibleNotificationScope(db, req.user!);

      const [existing] = await db
        .select({
          id: notifications.id,
          userId: notifications.userId,
          type: notifications.type,
          referenceId: notifications.referenceId,
        })
        .from(notifications)
        .where(eq(notifications.id, notificationId))
        .limit(1);

      if (!existing) {
        throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
      }
      if (existing.userId !== userId) {
        throw new AppError('You do not have permission to modify this notification.', 403, 'FORBIDDEN');
      }
      if (
        (existing.type === 'new_message' &&
          existing.referenceId !== null &&
          inaccessibleConvIds.has(existing.referenceId)) ||
        (existing.type === 'application_update' &&
          existing.referenceId !== null &&
          inaccessibleAppIds.has(existing.referenceId))
      ) {
        throw new AppError('You do not have permission to modify this notification.', 403, 'FORBIDDEN');
      }

      const [updated] = await db
        .update(notifications)
        .set({ isRead: true, readAt: now })
        .where(and(eq(notifications.id, notificationId), baseCondition))
        .returning();

      if (!updated) {
        throw new AppError('You do not have permission to modify this notification.', 403, 'FORBIDDEN');
      }

      const [{ unreadCount }] = await db
        .select({ unreadCount: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(baseCondition, eq(notifications.isRead, false)));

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

// Hard-delete all accessible notifications (preserves hidden historical notifications)
notificationsRouter.delete('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const db = getDb();
    const { baseCondition } = await buildAccessibleNotificationScope(db, req.user!);

    const deleted = await db
      .delete(notifications)
      .where(baseCondition)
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

// Hard-delete a single notification (ownership & company-membership enforced)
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
      const { baseCondition, inaccessibleConvIds, inaccessibleAppIds } =
        await buildAccessibleNotificationScope(db, req.user!);

      const [existing] = await db
        .select({
          id: notifications.id,
          userId: notifications.userId,
          type: notifications.type,
          referenceId: notifications.referenceId,
        })
        .from(notifications)
        .where(eq(notifications.id, notificationId))
        .limit(1);

      if (!existing) {
        throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
      }
      if (existing.userId !== userId) {
        throw new AppError(
          'You do not have permission to delete this notification.',
          403,
          'FORBIDDEN',
        );
      }
      if (
        (existing.type === 'new_message' &&
          existing.referenceId !== null &&
          inaccessibleConvIds.has(existing.referenceId)) ||
        (existing.type === 'application_update' &&
          existing.referenceId !== null &&
          inaccessibleAppIds.has(existing.referenceId))
      ) {
        throw new AppError(
          'You do not have permission to delete this notification.',
          403,
          'FORBIDDEN',
        );
      }

      const [deleted] = await db
        .delete(notifications)
        .where(and(eq(notifications.id, notificationId), baseCondition))
        .returning({ id: notifications.id });

      if (!deleted) {
        throw new AppError(
          'You do not have permission to delete this notification.',
          403,
          'FORBIDDEN',
        );
      }

      const [{ unreadCount }] = await db
        .select({ unreadCount: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(baseCondition, eq(notifications.isRead, false)));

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
