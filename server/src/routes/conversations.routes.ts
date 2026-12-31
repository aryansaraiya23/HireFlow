import { and, desc, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  applications,
  candidateProfiles,
  companies,
  companyMembers,
  conversationApplications,
  conversationParticipants,
  conversations,
  jobs,
  messages,
  notifications,
  recruiterProfiles,
  users,
} from '../db/schema.js';
import { requireAuth, requireRole, type AuthenticatedUser } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { emitToConversation, emitToUser } from '../socket.js';
import {
  AMBIGUOUS_CONVERSATION_NOTICE,
  RECRUITER_INACTIVE_NOTICE,
  evaluateConversationsForUser,
  getActiveMembershipKeys,
  isConversationAmbiguous,
} from '../utils/conversationAuth.js';

export const conversationsRouter = Router();

conversationsRouter.use(requireAuth);

const uuidSchema = z.string().uuid('Invalid identifier.');

const createConversationSchema = z.object({
  type: z.enum(['candidate_recruiter', 'recruiter_internal']),
  recipientUserId: z.string().uuid('Invalid recipient user ID.'),
  companyId: z.string().uuid('Invalid company ID.').optional(),
  applicationId: z.string().uuid('Invalid application ID.').optional(),
});

const createMessageSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty.')
    .max(4000, 'Message cannot exceed 4000 characters.'),
});

const messagesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

function buildPairKey(userA: string, userB: string): string {
  return [userA, userB].sort().join(':');
}

function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code === '23505' || record.cause?.code === '23505';
}

async function assertConversationAccess(conversationId: string, user: AuthenticatedUser) {
  const db = getDb();

  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!conv) {
    throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
  }

  const [participant] = await db
    .select()
    .from(conversationParticipants)
    .where(
      and(
        eq(conversationParticipants.conversationId, conversationId),
        eq(conversationParticipants.userId, user.userId),
      ),
    )
    .limit(1);

  if (!participant) {
    throw new AppError('You are not a participant in this conversation.', 403, 'FORBIDDEN');
  }

  const accessMap = await evaluateConversationsForUser(
    db,
    { userId: user.userId, role: user.role },
    [conv],
  );
  const access = accessMap.get(conv.id)!;

  if (user.role === 'recruiter' && access.isAmbiguous) {
    throw new AppError(
      'This conversation cannot be accessed because it contains cross-company records.',
      403,
      'CONVERSATION_AMBIGUOUS',
    );
  }

  if (!access.canAccess) {
    throw new AppError(
      conv.type === 'recruiter_internal'
        ? 'Only active company members can access internal company conversations.'
        : 'Only active members of this company can access this conversation.',
      403,
      'FORBIDDEN',
    );
  }

  return { conversation: conv, participant, access };
}

// Recruiter: list other active colleagues in the same company for internal messaging
conversationsRouter.get(
  '/company-colleagues',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId;
      const db = getDb();

      const [myMembership] = await db
        .select({ companyId: companyMembers.companyId })
        .from(companyMembers)
        .where(and(eq(companyMembers.userId, userId), eq(companyMembers.status, 'active')))
        .limit(1);

      if (!myMembership) {
        throw new AppError(
          'An active company membership is required to view company colleagues.',
          403,
          'FORBIDDEN',
        );
      }

      const colleagues = await db
        .select({
          userId: users.id,
          fullName: users.fullName,
          role: companyMembers.role,
          designation: recruiterProfiles.designation,
        })
        .from(companyMembers)
        .innerJoin(users, eq(companyMembers.userId, users.id))
        .leftJoin(recruiterProfiles, eq(users.id, recruiterProfiles.userId))
        .where(
          and(
            eq(companyMembers.companyId, myMembership.companyId),
            eq(companyMembers.status, 'active'),
            ne(companyMembers.userId, userId),
            isNull(users.deletedAt),
          ),
        )
        .orderBy(users.fullName);

      res.status(200).json({
        success: true,
        data: {
          companyId: myMembership.companyId,
          colleagues,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// List authenticated user's conversations with participant, company, job/app context, last message & unread count
conversationsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();

    const myParticipations = await db
      .select({
        conversation: conversations,
        myLastReadAt: conversationParticipants.lastReadAt,
        companyName: companies.name,
        companySlug: companies.slug,
      })
      .from(conversationParticipants)
      .innerJoin(conversations, eq(conversationParticipants.conversationId, conversations.id))
      .innerJoin(companies, eq(conversations.companyId, companies.id))
      .where(eq(conversationParticipants.userId, userId))
      .orderBy(desc(conversations.lastMessageAt));

    if (myParticipations.length === 0) {
      res.status(200).json({ success: true, data: { conversations: [] } });
      return;
    }

    // Evaluate company membership and cross-company ambiguity across all conversations
    const accessMap = await evaluateConversationsForUser(
      db,
      { userId, role: req.user!.role },
      myParticipations.map((r) => r.conversation),
    );

    const accessible = myParticipations.filter(
      (row) => accessMap.get(row.conversation.id)?.canAccess === true,
    );

    if (accessible.length === 0) {
      res.status(200).json({ success: true, data: { conversations: [] } });
      return;
    }

    const convIds = accessible.map((r) => r.conversation.id);

    // Fetch other participants (with recruiter designation or candidate location, never email/phone)
    const otherParticipantsRows = await db
      .select({
        conversationId: conversationParticipants.conversationId,
        userId: users.id,
        fullName: users.fullName,
        role: users.role,
        designation: recruiterProfiles.designation,
        location: candidateProfiles.location,
      })
      .from(conversationParticipants)
      .innerJoin(users, eq(conversationParticipants.userId, users.id))
      .leftJoin(recruiterProfiles, eq(users.id, recruiterProfiles.userId))
      .leftJoin(candidateProfiles, eq(users.id, candidateProfiles.userId))
      .where(
        and(
          inArray(conversationParticipants.conversationId, convIds),
          ne(conversationParticipants.userId, userId),
        ),
      );

    const otherByConv = new Map(otherParticipantsRows.map((p) => [p.conversationId, p]));

    // Fetch all linked applications per conversation (ordered most recently linked first)
    const convAppRows = await db
      .select({
        conversationId: conversationApplications.conversationId,
        id: applications.id,
        jobId: jobs.id,
        jobTitle: jobs.title,
        linkedAt: conversationApplications.linkedAt,
      })
      .from(conversationApplications)
      .innerJoin(applications, eq(conversationApplications.applicationId, applications.id))
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .where(inArray(conversationApplications.conversationId, convIds))
      .orderBy(desc(conversationApplications.linkedAt));

    const appsByConv = new Map<
      string,
      Array<{ id: string; jobId: string; jobTitle: string; linkedAt: Date }>
    >();
    for (const row of convAppRows) {
      const list = appsByConv.get(row.conversationId) ?? [];
      list.push({
        id: row.id,
        jobId: row.jobId,
        jobTitle: row.jobTitle,
        linkedAt: row.linkedAt,
      });
      appsByConv.set(row.conversationId, list);
    }

    // Fetch latest message & unread count per conversation
    const enriched = await Promise.all(
      accessible.map(async ({ conversation, myLastReadAt, companyName, companySlug }) => {
        const [lastMsg] = await db
          .select({
            id: messages.id,
            senderId: messages.senderId,
            body: messages.body,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .where(eq(messages.conversationId, conversation.id))
          .orderBy(desc(messages.createdAt))
          .limit(1);

        const unreadConditions = [
          eq(messages.conversationId, conversation.id),
          ne(messages.senderId, userId),
        ];
        if (myLastReadAt) {
          unreadConditions.push(gt(messages.createdAt, myLastReadAt));
        }

        const [{ unreadCount }] = await db
          .select({ unreadCount: sql<number>`count(*)::int` })
          .from(messages)
          .where(and(...unreadConditions));

        const other = otherByConv.get(conversation.id) ?? null;
        const linkedApplications = appsByConv.get(conversation.id) ?? [];
        // Recruiters viewing a candidate_recruiter thread should see candidate & job context, not their own company name
        const exposeCompanyContext =
          conversation.type === 'recruiter_internal' || req.user!.role === 'candidate';
        const access = accessMap.get(conversation.id)!;

        return {
          id: conversation.id,
          type: conversation.type,
          companyId: conversation.companyId,
          companyName: exposeCompanyContext ? companyName : null,
          companySlug: exposeCompanyContext ? companySlug : null,
          applications: linkedApplications,
          application: linkedApplications[0] ?? null,
          otherParticipant: other
            ? {
                id: other.userId,
                fullName: other.fullName,
                role: other.role,
                designation: other.designation,
                location: other.location,
              }
            : null,
          lastMessage: lastMsg ?? null,
          unreadCount,
          lastMessageAt: conversation.lastMessageAt,
          lastReadAt: myLastReadAt,
          canSend: access.canSend,
          isReadOnly: access.isReadOnly,
          readOnlyReason: access.readOnlyReason,
          readOnlyNotice: access.readOnlyNotice,
          isAmbiguous: access.isAmbiguous,
          recruiterActive: access.recruiterActive,
        };
      }),
    );

    res.status(200).json({
      success: true,
      data: { conversations: enriched },
    });
  } catch (err) {
    next(err);
  }
});

// Create or return an existing 1-to-1 conversation
conversationsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = createConversationSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid conversation request.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const senderId = req.user!.userId;
    const senderRole = req.user!.role;
    const { type, recipientUserId, companyId: rawCompanyId, applicationId } = parsed.data;

    if (recipientUserId === senderId) {
      throw new AppError('You cannot start a conversation with yourself.', 400, 'CANNOT_MESSAGE_SELF');
    }

    const db = getDb();

    const [recipient] = await db
      .select({
        id: users.id,
        role: users.role,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .where(eq(users.id, recipientUserId))
      .limit(1);

    if (!recipient || recipient.deletedAt !== null) {
      throw new AppError('Recipient user not found.', 404, 'RECIPIENT_NOT_FOUND');
    }

    let resolvedCompanyId: string;

    if (type === 'recruiter_internal') {
      if (senderRole !== 'recruiter') {
        throw new AppError(
          'Only recruiters can participate in internal company conversations.',
          403,
          'FORBIDDEN',
        );
      }
      if (recipient.role !== 'recruiter') {
        throw new AppError(
          'Internal company conversations must be between two recruiters.',
          400,
          'INVALID_PARTICIPANT',
        );
      }
      if (applicationId) {
        throw new AppError(
          'Internal recruiter conversations cannot be linked to an application.',
          400,
          'VALIDATION_ERROR',
        );
      }

      const [senderMembership] = await db
        .select({ companyId: companyMembers.companyId })
        .from(companyMembers)
        .where(and(eq(companyMembers.userId, senderId), eq(companyMembers.status, 'active')))
        .limit(1);

      if (!senderMembership) {
        throw new AppError(
          'An active company membership is required for internal messaging.',
          403,
          'FORBIDDEN',
        );
      }

      if (rawCompanyId && rawCompanyId !== senderMembership.companyId) {
        throw new AppError(
          'You can only create internal conversations within your active company.',
          403,
          'FORBIDDEN',
        );
      }

      const [recipientMembership] = await db
        .select({ id: companyMembers.id })
        .from(companyMembers)
        .where(
          and(
            eq(companyMembers.companyId, senderMembership.companyId),
            eq(companyMembers.userId, recipientUserId),
            eq(companyMembers.status, 'active'),
          ),
        )
        .limit(1);

      if (!recipientMembership) {
        throw new AppError(
          'Recipient must be an active member of your company.',
          403,
          'FORBIDDEN',
        );
      }

      resolvedCompanyId = senderMembership.companyId;
    } else {
      // candidate_recruiter
      if (senderRole === recipient.role) {
        throw new AppError(
          'Candidate-recruiter conversations require one candidate and one recruiter.',
          400,
          'INVALID_PARTICIPANT',
        );
      }

      const candidateId = senderRole === 'candidate' ? senderId : recipientUserId;
      const recruiterId = senderRole === 'recruiter' ? senderId : recipientUserId;

      if (applicationId) {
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

        if (appRow.candidateUserId !== candidateId) {
          throw new AppError(
            'Application does not belong to the specified candidate.',
            403,
            'FORBIDDEN',
          );
        }

        if (rawCompanyId && rawCompanyId !== appRow.companyId) {
          throw new AppError(
            'Company ID does not match the application job company.',
            400,
            'VALIDATION_ERROR',
          );
        }

        const [recMembership] = await db
          .select({ id: companyMembers.id })
          .from(companyMembers)
          .where(
            and(
              eq(companyMembers.companyId, appRow.companyId),
              eq(companyMembers.userId, recruiterId),
              eq(companyMembers.status, 'active'),
            ),
          )
          .limit(1);

        if (!recMembership) {
          throw new AppError(
            'Recruiter must be an active member of the job company.',
            403,
            'FORBIDDEN',
          );
        }

        resolvedCompanyId = appRow.companyId;
      } else {
        // General candidate_recruiter conversation (no application required)
        if (!rawCompanyId) {
          throw new AppError(
            'companyId is required for general candidate-recruiter conversations.',
            400,
            'VALIDATION_ERROR',
          );
        }

        const [company] = await db
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.id, rawCompanyId))
          .limit(1);

        if (!company) {
          throw new AppError('Company not found.', 404, 'COMPANY_NOT_FOUND');
        }

        const [recMembership] = await db
          .select({ id: companyMembers.id })
          .from(companyMembers)
          .where(
            and(
              eq(companyMembers.companyId, rawCompanyId),
              eq(companyMembers.userId, recruiterId),
              eq(companyMembers.status, 'active'),
            ),
          )
          .limit(1);

        if (!recMembership) {
          throw new AppError(
            'Recruiter must be an active member of the specified company.',
            403,
            'FORBIDDEN',
          );
        }

        resolvedCompanyId = rawCompanyId;
      }
    }

    const pairKey = buildPairKey(senderId, recipientUserId);

    const findExisting = async () => {
      const [existing] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.type, type),
            eq(conversations.companyId, resolvedCompanyId),
            eq(conversations.participantPairKey, pairKey),
          ),
        )
        .limit(1);
      return existing ?? null;
    };

    const assertExistingReusable = async (existingConv: typeof conversations.$inferSelect) => {
      if (existingConv.companyId !== resolvedCompanyId) {
        throw new AppError(
          'Conversation company does not match the requested company.',
          409,
          'COMPANY_MISMATCH',
        );
      }
      const ambiguous = await isConversationAmbiguous(db, existingConv.id, existingConv.companyId);
      if (ambiguous) {
        throw new AppError(
          'This conversation cannot be reused because it contains cross-company records.',
          senderRole === 'recruiter' ? 403 : 409,
          'CONVERSATION_AMBIGUOUS',
        );
      }
    };

    const linkApplicationAndCollect = async (existingConv: typeof conversations.$inferSelect) => {
      if (applicationId) {
        // Defense-in-depth: re-verify application job belongs strictly to existingConv.companyId
        const [appCompanyRow] = await db
          .select({ companyId: jobs.companyId })
          .from(applications)
          .innerJoin(jobs, eq(applications.jobId, jobs.id))
          .where(eq(applications.id, applicationId))
          .limit(1);

        if (!appCompanyRow || appCompanyRow.companyId !== existingConv.companyId) {
          throw new AppError(
            'Cannot link an application belonging to a different company.',
            409,
            'COMPANY_MISMATCH',
          );
        }

        await db
          .insert(conversationApplications)
          .values({
            conversationId: existingConv.id,
            applicationId,
          })
          .onConflictDoNothing();
      }
      const linked = await db
        .select({ applicationId: conversationApplications.applicationId })
        .from(conversationApplications)
        .where(eq(conversationApplications.conversationId, existingConv.id))
        .orderBy(desc(conversationApplications.linkedAt));
      return linked.map((r) => r.applicationId);
    };

    const existing = await findExisting();
    if (existing) {
      await assertExistingReusable(existing);
      const applicationIds = await linkApplicationAndCollect(existing);
      res.status(200).json({
        success: true,
        data: {
          conversation: {
            ...existing,
            applicationIds,
          },
          created: false,
        },
      });
      return;
    }

    try {
      const created = await db.transaction(async (tx) => {
        const [conv] = await tx
          .insert(conversations)
          .values({
            type,
            companyId: resolvedCompanyId,
            participantPairKey: pairKey,
          })
          .returning();

        const now = new Date();
        await tx.insert(conversationParticipants).values([
          {
            conversationId: conv.id,
            userId: senderId,
            lastReadAt: now,
          },
          {
            conversationId: conv.id,
            userId: recipientUserId,
            lastReadAt: null,
          },
        ]);

        if (applicationId) {
          await tx
            .insert(conversationApplications)
            .values({
              conversationId: conv.id,
              applicationId,
            })
            .onConflictDoNothing();
        }

        return conv;
      });

      res.status(201).json({
        success: true,
        data: {
          conversation: {
            ...created,
            applicationIds: applicationId ? [applicationId] : [],
          },
          created: true,
        },
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        const raceExisting = await findExisting();
        if (raceExisting) {
          await assertExistingReusable(raceExisting);
          const applicationIds = await linkApplicationAndCollect(raceExisting);
          res.status(200).json({
            success: true,
            data: {
              conversation: {
                ...raceExisting,
                applicationIds,
              },
              created: false,
            },
          });
          return;
        }
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// Get paginated message history for a conversation
conversationsRouter.get(
  '/:conversationId/messages',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.conversationId);
      if (!idCheck.success) {
        throw new AppError('Invalid conversation ID.', 400, 'VALIDATION_ERROR');
      }

      const parsedQuery = messagesQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        const firstIssue = parsedQuery.error.issues[0]?.message ?? 'Invalid pagination parameters.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const conversationId = idCheck.data;
      const { page, limit } = parsedQuery.data;
      const { access } = await assertConversationAccess(conversationId, req.user!);

      const db = getDb();
      const offset = (page - 1) * limit;

      const [{ total }] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(messages)
        .where(eq(messages.conversationId, conversationId));

      const rows = await db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          senderId: messages.senderId,
          senderName: users.fullName,
          body: messages.body,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .innerJoin(users, eq(messages.senderId, users.id))
        .where(eq(messages.conversationId, conversationId))
        .orderBy(desc(messages.createdAt))
        .limit(limit)
        .offset(offset);

      // Return chronological order for display
      const chronological = [...rows].reverse();

      res.status(200).json({
        success: true,
        data: {
          messages: chronological,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
          },
          conversationState: {
            canSend: access.canSend,
            isReadOnly: access.isReadOnly,
            readOnlyReason: access.readOnlyReason,
            readOnlyNotice: access.readOnlyNotice,
            isAmbiguous: access.isAmbiguous,
            recruiterActive: access.recruiterActive,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Send a message in a conversation (persists message, updates conversation metadata, creates notification)
conversationsRouter.post(
  '/:conversationId/messages',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.conversationId);
      if (!idCheck.success) {
        throw new AppError('Invalid conversation ID.', 400, 'VALIDATION_ERROR');
      }

      const parsed = createMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid message.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const conversationId = idCheck.data;
      const senderId = req.user!.userId;
      const { conversation, access } = await assertConversationAccess(conversationId, req.user!);

      if (access.isAmbiguous) {
        throw new AppError(AMBIGUOUS_CONVERSATION_NOTICE, 403, 'CONVERSATION_AMBIGUOUS');
      }

      if (!access.canSend) {
        throw new AppError(
          conversation.type === 'recruiter_internal'
            ? 'Cannot send message because a recipient is no longer an active member of this company.'
            : RECRUITER_INACTIVE_NOTICE,
          403,
          conversation.type === 'recruiter_internal'
            ? 'RECIPIENT_NOT_ACTIVE'
            : 'RECRUITER_NOT_ACTIVE',
        );
      }

      const db = getDb();
      const body = parsed.data.body;

      const txResult = await db.transaction(async (tx) => {
        // Re-verify active company membership inside transaction before persisting message or notification
        const participantRows = await tx
          .select({
            userId: conversationParticipants.userId,
            role: users.role,
            deletedAt: users.deletedAt,
          })
          .from(conversationParticipants)
          .innerJoin(users, eq(conversationParticipants.userId, users.id))
          .where(eq(conversationParticipants.conversationId, conversationId));

        const recruiterIds = participantRows
          .filter((p) => p.role === 'recruiter')
          .map((p) => p.userId);
        const activeKeys = await getActiveMembershipKeys(
          tx as unknown as typeof db,
          [conversation.companyId],
          recruiterIds,
        );

        const recipientRow = participantRows.find((p) => p.userId !== senderId) ?? null;

        if (conversation.type === 'recruiter_internal') {
          const senderActive = activeKeys.has(`${conversation.companyId}:${senderId}`);
          if (!senderActive) {
            throw new AppError(
              'Only active company members can send internal messages.',
              403,
              'FORBIDDEN',
            );
          }
          if (
            !recipientRow ||
            recipientRow.role !== 'recruiter' ||
            recipientRow.deletedAt !== null ||
            !activeKeys.has(`${conversation.companyId}:${recipientRow.userId}`)
          ) {
            throw new AppError(
              'Cannot send message because a recipient is no longer an active member of this company.',
              403,
              'RECIPIENT_NOT_ACTIVE',
            );
          }
        } else {
          const recruiterParticipant = participantRows.find((p) => p.role === 'recruiter') ?? null;
          if (
            !recruiterParticipant ||
            recruiterParticipant.deletedAt !== null ||
            !activeKeys.has(`${conversation.companyId}:${recruiterParticipant.userId}`)
          ) {
            throw new AppError(RECRUITER_INACTIVE_NOTICE, 403, 'RECRUITER_NOT_ACTIVE');
          }
        }

        const now = new Date();
        const [inserted] = await tx
          .insert(messages)
          .values({
            conversationId,
            senderId,
            body,
          })
          .returning();

        await tx
          .update(conversations)
          .set({ lastMessageAt: now, updatedAt: now })
          .where(eq(conversations.id, conversationId));

        await tx
          .update(conversationParticipants)
          .set({ lastReadAt: now })
          .where(
            and(
              eq(conversationParticipants.conversationId, conversationId),
              eq(conversationParticipants.userId, senderId),
            ),
          );

        const [senderUser] = await tx
          .select({ fullName: users.fullName })
          .from(users)
          .where(eq(users.id, senderId))
          .limit(1);

        let createdNotification = null;
        if (recipientRow && recipientRow.deletedAt === null) {
          const preview = body.length > 100 ? `${body.slice(0, 97)}...` : body;
          const [notif] = await tx
            .insert(notifications)
            .values({
              userId: recipientRow.userId,
              type: 'new_message',
              title: `New message from ${senderUser?.fullName ?? 'HireFlow user'}`,
              body: preview,
              linkPath: `/messages?conversationId=${conversationId}`,
              referenceId: conversationId,
            })
            .returning();
          createdNotification = notif;
        }

        return {
          message: {
            ...inserted,
            senderName: senderUser?.fullName ?? '',
          },
          recipientUserId: recipientRow?.userId ?? null,
          notification: createdNotification,
        };
      });

      // Emit real-time events only after PostgreSQL transaction commits
      emitToConversation(conversationId, 'message:new', {
        conversationId,
        message: txResult.message,
      });
      if (txResult.recipientUserId) {
        emitToUser(txResult.recipientUserId, 'message:new', {
          conversationId,
          message: txResult.message,
        });
        if (txResult.notification) {
          emitToUser(txResult.recipientUserId, 'notification:new', {
            notification: txResult.notification,
          });
        }
      }

      res.status(201).json({
        success: true,
        data: {
          message: txResult.message,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Mark conversation as read for the authenticated participant
conversationsRouter.patch(
  '/:conversationId/read',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.conversationId);
      if (!idCheck.success) {
        throw new AppError('Invalid conversation ID.', 400, 'VALIDATION_ERROR');
      }

      const conversationId = idCheck.data;
      const userId = req.user!.userId;
      await assertConversationAccess(conversationId, req.user!);

      const db = getDb();
      const now = new Date();
      await db
        .update(conversationParticipants)
        .set({ lastReadAt: now })
        .where(
          and(
            eq(conversationParticipants.conversationId, conversationId),
            eq(conversationParticipants.userId, userId),
          ),
        );

      emitToConversation(conversationId, 'conversation:read', {
        conversationId,
        userId,
        lastReadAt: now,
      });
      emitToUser(userId, 'conversation:read', {
        conversationId,
        userId,
        lastReadAt: now,
      });

      res.status(200).json({
        success: true,
        data: {
          conversationId,
          lastReadAt: now,
          unreadCount: 0,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
