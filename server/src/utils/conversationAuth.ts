import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { HireFlowDb } from '../db/index.js';
import {
  applications,
  companyMembers,
  conversationApplications,
  conversationParticipants,
  conversations,
  jobs,
  users,
  type ConversationType,
  type UserRole,
} from '../db/schema.js';

export const RECRUITER_INACTIVE_NOTICE = 'This recruiter is no longer at this company.';
export const AMBIGUOUS_CONVERSATION_NOTICE =
  'This conversation is read-only because it references applications from more than one company.';

export type ConversationReadOnlyReason = 'recruiter_inactive' | 'ambiguous_company' | null;

export interface ConversationAccessSummary {
  conversationId: string;
  type: ConversationType;
  companyId: string;
  isAmbiguous: boolean;
  recruiterActive: boolean;
  canAccess: boolean;
  canSend: boolean;
  isReadOnly: boolean;
  readOnlyReason: ConversationReadOnlyReason;
  readOnlyNotice: string | null;
}

/**
 * Finds which of the provided conversations contain any linked application
 * whose job belongs to a company different from `conversations.company_id`.
 * Ambiguous conversations must never be exposed to recruiters.
 */
export async function findAmbiguousConversationIds(
  db: HireFlowDb,
  convList: Array<{ id: string; companyId: string }>,
): Promise<Set<string>> {
  const ambiguous = new Set<string>();
  if (convList.length === 0) return ambiguous;

  const companyByConv = new Map(convList.map((c) => [c.id, c.companyId]));
  const convIds = convList.map((c) => c.id);

  const rows = await db
    .select({
      conversationId: conversationApplications.conversationId,
      appCompanyId: jobs.companyId,
    })
    .from(conversationApplications)
    .innerJoin(applications, eq(conversationApplications.applicationId, applications.id))
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(inArray(conversationApplications.conversationId, convIds));

  for (const row of rows) {
    const expectedCompanyId = companyByConv.get(row.conversationId);
    if (expectedCompanyId !== undefined && row.appCompanyId !== expectedCompanyId) {
      ambiguous.add(row.conversationId);
    }
  }

  return ambiguous;
}

/**
 * Checks whether a single conversation has cross-company linked applications.
 */
export async function isConversationAmbiguous(
  db: HireFlowDb,
  conversationId: string,
  companyId: string,
): Promise<boolean> {
  const set = await findAmbiguousConversationIds(db, [{ id: conversationId, companyId }]);
  return set.has(conversationId);
}

/**
 * Returns the set of `(companyId:userId)` keys for which `userId` is currently an
 * active, non-deleted member of `companyId`.
 */
export async function getActiveMembershipKeys(
  db: HireFlowDb,
  companyIds: string[],
  userIds: string[],
): Promise<Set<string>> {
  const keys = new Set<string>();
  const uniqueCompanies = Array.from(new Set(companyIds));
  const uniqueUsers = Array.from(new Set(userIds));
  if (uniqueCompanies.length === 0 || uniqueUsers.length === 0) return keys;

  const rows = await db
    .select({
      companyId: companyMembers.companyId,
      userId: companyMembers.userId,
    })
    .from(companyMembers)
    .innerJoin(users, eq(companyMembers.userId, users.id))
    .where(
      and(
        inArray(companyMembers.companyId, uniqueCompanies),
        inArray(companyMembers.userId, uniqueUsers),
        eq(companyMembers.status, 'active'),
        isNull(users.deletedAt),
      ),
    );

  for (const row of rows) {
    keys.add(`${row.companyId}:${row.userId}`);
  }
  return keys;
}

/**
 * Batch-evaluates access, sendability, ambiguity, and read-only notices for a
 * user across a set of conversations.
 */
export async function evaluateConversationsForUser(
  db: HireFlowDb,
  user: { userId: string; role: UserRole },
  convList: Array<{ id: string; type: ConversationType; companyId: string }>,
): Promise<Map<string, ConversationAccessSummary>> {
  const result = new Map<string, ConversationAccessSummary>();
  if (convList.length === 0) return result;

  const convIds = convList.map((c) => c.id);
  const companyIds = convList.map((c) => c.companyId);

  const [ambiguousIds, participantRows] = await Promise.all([
    findAmbiguousConversationIds(db, convList),
    db
      .select({
        conversationId: conversationParticipants.conversationId,
        userId: users.id,
        role: users.role,
        deletedAt: users.deletedAt,
      })
      .from(conversationParticipants)
      .innerJoin(users, eq(conversationParticipants.userId, users.id))
      .where(inArray(conversationParticipants.conversationId, convIds)),
  ]);

  const participantsByConv = new Map<
    string,
    Array<{ userId: string; role: UserRole; deletedAt: Date | null }>
  >();
  const recruiterUserIds: string[] = [user.userId];
  for (const row of participantRows) {
    const list = participantsByConv.get(row.conversationId) ?? [];
    list.push({ userId: row.userId, role: row.role, deletedAt: row.deletedAt });
    participantsByConv.set(row.conversationId, list);
    if (row.role === 'recruiter') {
      recruiterUserIds.push(row.userId);
    }
  }

  const activeKeys = await getActiveMembershipKeys(db, companyIds, recruiterUserIds);

  for (const conv of convList) {
    const participants = participantsByConv.get(conv.id) ?? [];
    const isParticipant = participants.some((p) => p.userId === user.userId);
    const isAmbiguous = ambiguousIds.has(conv.id);

    if (!isParticipant) {
      result.set(conv.id, {
        conversationId: conv.id,
        type: conv.type,
        companyId: conv.companyId,
        isAmbiguous,
        recruiterActive: false,
        canAccess: false,
        canSend: false,
        isReadOnly: true,
        readOnlyReason: isAmbiguous ? 'ambiguous_company' : null,
        readOnlyNotice: isAmbiguous ? AMBIGUOUS_CONVERSATION_NOTICE : null,
      });
      continue;
    }

    if (conv.type === 'recruiter_internal') {
      const requesterActive =
        user.role === 'recruiter' && activeKeys.has(`${conv.companyId}:${user.userId}`);
      const allParticipantsActive =
        participants.length >= 2 &&
        participants.every(
          (p) =>
            p.role === 'recruiter' &&
            p.deletedAt === null &&
            activeKeys.has(`${conv.companyId}:${p.userId}`),
        );
      const canAccess = !isAmbiguous && requesterActive;
      const canSend = canAccess && allParticipantsActive;

      result.set(conv.id, {
        conversationId: conv.id,
        type: conv.type,
        companyId: conv.companyId,
        isAmbiguous,
        recruiterActive: allParticipantsActive,
        canAccess,
        canSend,
        isReadOnly: !canSend,
        readOnlyReason: isAmbiguous
          ? 'ambiguous_company'
          : allParticipantsActive
            ? null
            : 'recruiter_inactive',
        readOnlyNotice: isAmbiguous
          ? AMBIGUOUS_CONVERSATION_NOTICE
          : allParticipantsActive
            ? null
            : RECRUITER_INACTIVE_NOTICE,
      });
      continue;
    }

    // candidate_recruiter
    const recruiterParticipants = participants.filter((p) => p.role === 'recruiter');
    const recruiterActive =
      recruiterParticipants.length === 1 &&
      recruiterParticipants[0].deletedAt === null &&
      activeKeys.has(`${conv.companyId}:${recruiterParticipants[0].userId}`);

    if (user.role === 'recruiter') {
      const requesterActive = activeKeys.has(`${conv.companyId}:${user.userId}`);
      const canAccess = !isAmbiguous && requesterActive;
      result.set(conv.id, {
        conversationId: conv.id,
        type: conv.type,
        companyId: conv.companyId,
        isAmbiguous,
        recruiterActive,
        canAccess,
        canSend: canAccess && recruiterActive,
        isReadOnly: !(canAccess && recruiterActive),
        readOnlyReason: isAmbiguous
          ? 'ambiguous_company'
          : recruiterActive
            ? null
            : 'recruiter_inactive',
        readOnlyNotice: isAmbiguous
          ? AMBIGUOUS_CONVERSATION_NOTICE
          : recruiterActive
            ? null
            : RECRUITER_INACTIVE_NOTICE,
      });
    } else {
      // Candidate always retains read access to historical messages; sending requires
      // an unambiguous conversation and an active recruiter in that company.
      const readOnlyReason: ConversationReadOnlyReason = isAmbiguous
        ? 'ambiguous_company'
        : recruiterActive
          ? null
          : 'recruiter_inactive';
      const readOnlyNotice =
        readOnlyReason === 'ambiguous_company'
          ? AMBIGUOUS_CONVERSATION_NOTICE
          : readOnlyReason === 'recruiter_inactive'
            ? RECRUITER_INACTIVE_NOTICE
            : null;
      const canSend = readOnlyReason === null;

      result.set(conv.id, {
        conversationId: conv.id,
        type: conv.type,
        companyId: conv.companyId,
        isAmbiguous,
        recruiterActive,
        canAccess: true,
        canSend,
        isReadOnly: !canSend,
        readOnlyReason,
        readOnlyNotice,
      });
    }
  }

  return result;
}

/**
 * Given a recruiter user and a list of `new_message` notification `referenceId`
 * (conversationId) values, returns the subset of conversation IDs that the
 * recruiter is currently NOT authorized to see (ambiguous or inactive membership).
 */
export async function getInaccessibleConversationIdsForRecruiter(
  db: HireFlowDb,
  userId: string,
  conversationIds: string[],
): Promise<string[]> {
  const uniqueIds = Array.from(new Set(conversationIds));
  if (uniqueIds.length === 0) return [];

  const convRows = await db
    .select({
      id: conversations.id,
      type: conversations.type,
      companyId: conversations.companyId,
    })
    .from(conversations)
    .where(inArray(conversations.id, uniqueIds));

  if (convRows.length === 0) return [];

  const accessMap = await evaluateConversationsForUser(
    db,
    { userId, role: 'recruiter' },
    convRows,
  );

  const inaccessible: string[] = [];
  for (const conv of convRows) {
    const access = accessMap.get(conv.id);
    if (!access || !access.canAccess) {
      inaccessible.push(conv.id);
    }
  }
  return inaccessible;
}

/**
 * Given a recruiter user and a list of `application_update` notification
 * `referenceId` (`applications.id`) values, returns the subset whose job's
 * company does NOT have an active membership for that recruiter.
 */
export async function getInaccessibleApplicationIdsForRecruiter(
  db: HireFlowDb,
  userId: string,
  applicationIds: string[],
): Promise<string[]> {
  const uniqueIds = Array.from(new Set(applicationIds));
  if (uniqueIds.length === 0) return [];

  const appRows = await db
    .select({
      applicationId: applications.id,
      companyId: jobs.companyId,
    })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(inArray(applications.id, uniqueIds));

  if (appRows.length === 0) return [];

  const activeKeys = await getActiveMembershipKeys(
    db,
    appRows.map((r) => r.companyId),
    [userId],
  );

  const inaccessible: string[] = [];
  for (const row of appRows) {
    if (!activeKeys.has(`${row.companyId}:${userId}`)) {
      inaccessible.push(row.applicationId);
    }
  }
  return inaccessible;
}
