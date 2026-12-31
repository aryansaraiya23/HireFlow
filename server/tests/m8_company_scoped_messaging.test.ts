import http from 'node:http';
import { eq, inArray, like } from 'drizzle-orm';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import {
  applications,
  companies,
  conversationApplications,
  conversationParticipants,
  conversations,
  jobs,
  messages,
  notifications,
  users,
} from '../src/db/schema.js';
import { closeSocketServer, initSocketServer } from '../src/socket.js';
import {
  AMBIGUOUS_CONVERSATION_NOTICE,
  RECRUITER_INACTIVE_NOTICE,
} from '../src/utils/conversationAuth.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const PASSWORD = 'StrongPassword123';

const EMAILS = {
  adminA: `cs-admin-a-${RUN_ID}@hireflow-cs-test.local`,
  recA: `cs-rec-a-${RUN_ID}@hireflow-cs-test.local`,
  adminB: `cs-admin-b-${RUN_ID}@hireflow-cs-test.local`,
  recC: `cs-rec-c-${RUN_ID}@hireflow-cs-test.local`,
  cand: `cs-cand-${RUN_ID}@hireflow-cs-test.local`,
};

function connectClient(baseUrl: string, token: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    client.once('connect', () => resolve(client));
    client.once('connect_error', (err) => {
      client.disconnect();
      reject(err);
    });
  });
}

function expectNoEvent(socket: ClientSocket, event: string, waitMs = 350): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, waitMs);
    const handler = () => {
      clearTimeout(timer);
      reject(new Error(`Unexpected socket event received: ${event}`));
    };
    socket.once(event, handler);
  });
}

describe('Company-Scoped Conversations & Removal Authorization', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;
  let httpServer: http.Server;
  let baseUrl = '';

  const adminAAgent = request.agent(app);
  const recAAgent = request.agent(app);
  const adminBAgent = request.agent(app);
  const recCAgent = request.agent(app);
  const candAgent = request.agent(app);

  let adminAId = '';
  let recAId = '';
  let recAMembershipAId = '';
  let adminBId = '';
  let recCId = '';
  let candId = '';

  let companyAId = '';
  let companyBId = '';
  let companyCId = '';

  let jobA1Id = '';
  let jobA2Id = '';
  let jobBId = '';
  let appA1Id = '';
  let appA2Id = '';
  let appBId = '';

  let convAId = '';
  let convBId = '';
  let internalAId = '';
  let convCId = '';
  let ambiguousConvId = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test HTTP server');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const [aa, ra, ab, rc, c] = await Promise.all([
      adminAAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Admin A',
        email: EMAILS.adminA,
        password: PASSWORD,
      }),
      recAAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Recruiter A',
        email: EMAILS.recA,
        password: PASSWORD,
      }),
      adminBAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Admin B',
        email: EMAILS.adminB,
        password: PASSWORD,
      }),
      recCAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Recruiter C',
        email: EMAILS.recC,
        password: PASSWORD,
      }),
      candAgent.post('/api/auth/candidate/register').send({
        fullName: 'Candidate Shared',
        email: EMAILS.cand,
        password: PASSWORD,
      }),
    ]);

    adminAId = aa.body.data.user.id;
    recAId = ra.body.data.user.id;
    adminBId = ab.body.data.user.id;
    recCId = rc.body.data.user.id;
    candId = c.body.data.user.id;

    // Create companies A, B, C
    const [coA, coB, coC] = await Promise.all([
      adminAAgent.post('/api/companies').send({
        name: `CS Company A ${RUN_ID}`,
        industry: 'Software',
        description: 'Company A for company-scoped messaging tests.',
      }),
      adminBAgent.post('/api/companies').send({
        name: `CS Company B ${RUN_ID}`,
        industry: 'Fintech',
        description: 'Company B for company-scoped messaging tests.',
      }),
      recCAgent.post('/api/companies').send({
        name: `CS Company C ${RUN_ID}`,
        industry: 'Healthcare',
        description: 'Unrelated Company C for isolation regression tests.',
      }),
    ]);

    companyAId = coA.body.data.company.id;
    companyBId = coB.body.data.company.id;
    companyCId = coC.body.data.company.id;

    // Recruiter A joins Company A and is approved
    const joinA = await recAAgent.post(`/api/companies/${companyAId}/join`);
    recAMembershipAId = joinA.body.data.membership.id;
    await adminAAgent
      .patch(`/api/companies/${companyAId}/members/${recAMembershipAId}`)
      .send({ action: 'approve' });

    // Candidate profile + jobs + applications
    await candAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Candidate Shared',
      location: 'Bengaluru',
      summary: 'Candidate for company-scoped conversation isolation testing.',
      skills: ['TypeScript', 'PostgreSQL'],
      education: [],
      experience: [],
    });

    const jA1 = await adminAAgent.post('/api/jobs').send({
      title: `CS Job A1 ${RUN_ID}`,
      description: 'First job at Company A for conversation reuse test.',
      location: 'Remote',
      skillsRequired: ['TypeScript'],
    });
    jobA1Id = jA1.body.data.job.id;
    await adminAAgent.patch(`/api/jobs/${jobA1Id}/publish`);

    const jA2 = await adminAAgent.post('/api/jobs').send({
      title: `CS Job A2 ${RUN_ID}`,
      description: 'Second job at Company A for same-company reuse test.',
      location: 'Remote',
      skillsRequired: ['PostgreSQL'],
    });
    jobA2Id = jA2.body.data.job.id;
    await adminAAgent.patch(`/api/jobs/${jobA2Id}/publish`);

    const jB = await adminBAgent.post('/api/jobs').send({
      title: `CS Job B1 ${RUN_ID}`,
      description: 'Job at Company B for cross-company separation test.',
      location: 'Remote',
      skillsRequired: ['TypeScript'],
    });
    jobBId = jB.body.data.job.id;
    await adminBAgent.patch(`/api/jobs/${jobBId}/publish`);

    const [a1, a2, abApp] = await Promise.all([
      candAgent.post('/api/applications').send({ jobId: jobA1Id }),
      candAgent.post('/api/applications').send({ jobId: jobA2Id }),
      candAgent.post('/api/applications').send({ jobId: jobBId }),
    ]);
    appA1Id = a1.body.data.application.id;
    appA2Id = a2.body.data.application.id;
    appBId = abApp.body.data.application.id;
  }, 30000);

  afterAll(async () => {
    try {
      await closeSocketServer();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      const db = getDb();
      const compIds = [companyAId, companyBId, companyCId].filter(Boolean);
      if (compIds.length > 0) {
        const companyJobs = await db
          .select({ id: jobs.id })
          .from(jobs)
          .where(inArray(jobs.companyId, compIds));
        const allJobIds = companyJobs.map((j) => j.id);
        if (allJobIds.length > 0) {
          await db.delete(applications).where(inArray(applications.jobId, allJobIds));
          await db.delete(jobs).where(inArray(jobs.id, allJobIds));
        }
        await db.delete(companies).where(inArray(companies.id, compIds));
      }
      await db.delete(users).where(like(users.email, '%@hireflow-cs-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('reuses the same conversation within Company A, handles concurrent creation, and rejects cross-company application linking', async () => {
    // Concurrent same-company creation -> one conversation row
    const [r1, r2] = await Promise.all([
      candAgent.post('/api/conversations').send({
        type: 'candidate_recruiter',
        recipientUserId: recAId,
        companyId: companyAId,
      }),
      recAAgent.post('/api/conversations').send({
        type: 'candidate_recruiter',
        recipientUserId: candId,
        applicationId: appA1Id,
      }),
    ]);

    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 201]);
    convAId = r1.body.data.conversation.id as string;
    expect(r2.body.data.conversation.id).toBe(convAId);

    // Same candidate + recruiter + second application in Company A -> reused
    const reuseRes = await recAAgent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: candId,
      applicationId: appA2Id,
    });
    expect(reuseRes.status).toBe(200);
    expect(reuseRes.body.data.created).toBe(false);
    expect(reuseRes.body.data.conversation.id).toBe(convAId);
    expect(reuseRes.body.data.conversation.applicationIds).toContain(appA1Id);
    expect(reuseRes.body.data.conversation.applicationIds).toContain(appA2Id);

    // Cannot link Company B application with Company A companyId
    const mismatchRes = await recAAgent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: candId,
      companyId: companyAId,
      applicationId: appBId,
    });
    expect(mismatchRes.status).toBe(400);

    // Seed messages in Company A candidate thread & internal thread
    const msgA = await candAgent
      .post(`/api/conversations/${convAId}/messages`)
      .send({ body: 'Hello Recruiter A at Company A' });
    expect(msgA.status).toBe(201);

    const internalRes = await adminAAgent.post('/api/conversations').send({
      type: 'recruiter_internal',
      recipientUserId: recAId,
    });
    expect(internalRes.status).toBe(201);
    internalAId = internalRes.body.data.conversation.id;

    // Duplicate recruiter_internal for same company & pair returns existing row
    const [intDup1, intDup2] = await Promise.all([
      adminAAgent.post('/api/conversations').send({
        type: 'recruiter_internal',
        recipientUserId: recAId,
      }),
      recAAgent.post('/api/conversations').send({
        type: 'recruiter_internal',
        recipientUserId: adminAId,
      }),
    ]);
    expect(intDup1.body.data.conversation.id).toBe(internalAId);
    expect(intDup2.body.data.conversation.id).toBe(internalAId);

    const intMsg = await adminAAgent
      .post(`/api/conversations/${internalAId}/messages`)
      .send({ body: 'Internal Company A message' });
    expect(intMsg.status).toBe(201);

    // Unrelated candidate-recruiter conversation at Company C
    const cRes = await candAgent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: recCId,
      companyId: companyCId,
    });
    expect(cRes.status).toBe(201);
    convCId = cRes.body.data.conversation.id;
    await candAgent
      .post(`/api/conversations/${convCId}/messages`)
      .send({ body: 'Unrelated Company C message' });

    // Confirm DB enforces uniqueness per (type, company_id, participant_pair_key)
    const db = getDb();
    const pairKey = [candId, recAId].sort().join(':');
    await expect(
      db.insert(conversations).values({
        type: 'candidate_recruiter',
        companyId: companyAId,
        participantPairKey: pairKey,
      }),
    ).rejects.toThrow();

    const intPairKey = [adminAId, recAId].sort().join(':');
    await expect(
      db.insert(conversations).values({
        type: 'recruiter_internal',
        companyId: companyAId,
        participantPairKey: intPairKey,
      }),
    ).rejects.toThrow();
  }, 25000);

  it('locks down removed recruiter across REST, notifications, unread counts, and Socket.IO while keeping candidate read-only', async () => {
    const recATok = await recAAgent.post('/api/auth/socket-token');
    const recASocket = await connectClient(baseUrl, recATok.body.data.token);

    try {
      // Join both Company A rooms while active
      const joinCandA = await new Promise<{ ok: boolean }>((resolve) => {
        recASocket.emit('conversation:join', convAId, resolve);
      });
      const joinIntA = await new Promise<{ ok: boolean }>((resolve) => {
        recASocket.emit('conversation:join', internalAId, resolve);
      });
      expect(joinCandA.ok).toBe(true);
      expect(joinIntA.ok).toBe(true);

      // Remove Recruiter A from Company A
      const remRes = await adminAAgent.delete(
        `/api/companies/${companyAId}/members/${recAMembershipAId}`,
      );
      expect(remRes.status).toBe(200);

      // Recruiter A cannot see Company A threads, previews, or unread counts
      const recAList = await recAAgent.get('/api/conversations');
      expect(recAList.status).toBe(200);
      expect(recAList.body.data.conversations).toHaveLength(0);

      // Recruiter A cannot read, send, or mark-read either Company A conversation
      for (const cid of [convAId, internalAId]) {
        expect((await recAAgent.get(`/api/conversations/${cid}/messages`)).status).toBe(403);
        expect(
          (await recAAgent.post(`/api/conversations/${cid}/messages`).send({ body: 'Blocked' }))
            .status,
        ).toBe(403);
        expect((await recAAgent.patch(`/api/conversations/${cid}/read`)).status).toBe(403);

        const rejoin = await new Promise<{ ok: boolean }>((resolve) => {
          recASocket.emit('conversation:join', cid, resolve);
        });
        expect(rejoin.ok).toBe(false);
      }

      // Recruiter A disappears from Company A active colleague list
      const colleagues = await adminAAgent.get('/api/conversations/company-colleagues');
      expect(colleagues.status).toBe(200);
      expect(colleagues.body.data.colleagues).toHaveLength(0);

      // Company A internal & candidate new_message notifications are hidden from Recruiter A without being deleted
      // (Pre-removal M9 application_update notifications are outside Option B's messaging-only scope)
      const recANotifs = await recAAgent.get('/api/notifications');
      expect(recANotifs.status).toBe(200);
      const visibleMsgNotifs = (
        recANotifs.body.data.notifications as Array<{
          id: string;
          type: string;
          referenceId: string | null;
        }>
      ).filter((n) => n.type === 'new_message');
      expect(visibleMsgNotifs).toHaveLength(0);

      const db = getDb();
      const persistedMsgNotifs = (
        await db.select().from(notifications).where(eq(notifications.userId, recAId))
      ).filter((n) => n.type === 'new_message');
      expect(persistedMsgNotifs.length).toBeGreaterThanOrEqual(2);
      expect(persistedMsgNotifs.some((n) => n.referenceId === convAId)).toBe(true);
      expect(persistedMsgNotifs.some((n) => n.referenceId === internalAId)).toBe(true);

      // Direct notification read/delete endpoints cannot bypass company scoping
      for (const n of persistedMsgNotifs) {
        expect((await recAAgent.patch(`/api/notifications/${n.id}/read`)).status).toBe(403);
        expect((await recAAgent.delete(`/api/notifications/${n.id}`)).status).toBe(403);
      }

      // Unread count must equal only the non-hidden notifications (excludes both Company A new_message rows)
      const expectedVisibleUnread = (
        recANotifs.body.data.notifications as Array<{ isRead: boolean }>
      ).filter((n) => !n.isRead).length;
      expect(recANotifs.body.data.unreadCount).toBe(expectedVisibleUnread);

      // Admin A cannot deliver new internal messages/notifications to removed Recruiter A
      const noMsgPromise = expectNoEvent(recASocket, 'message:new');
      const noNotifPromise = expectNoEvent(recASocket, 'notification:new');
      const sendIntBlocked = await adminAAgent
        .post(`/api/conversations/${internalAId}/messages`)
        .send({ body: 'Should not reach removed member' });
      expect(sendIntBlocked.status).toBe(403);
      expect(sendIntBlocked.body.error.code).toBe('RECIPIENT_NOT_ACTIVE');

      // Candidate retains full history, sees inactive notice, and cannot send new messages
      const candList = await candAgent.get('/api/conversations');
      const candConvA = (
        candList.body.data.conversations as Array<{
          id: string;
          canSend: boolean;
          isReadOnly: boolean;
          readOnlyNotice: string | null;
        }>
      ).find((c) => c.id === convAId);
      expect(candConvA).toBeDefined();
      expect(candConvA!.canSend).toBe(false);
      expect(candConvA!.isReadOnly).toBe(true);
      expect(candConvA!.readOnlyNotice).toBe(RECRUITER_INACTIVE_NOTICE);

      const candMsgs = await candAgent.get(`/api/conversations/${convAId}/messages`);
      expect(candMsgs.status).toBe(200);
      expect(candMsgs.body.data.messages).toHaveLength(1);
      expect(candMsgs.body.data.messages[0].body).toBe('Hello Recruiter A at Company A');
      expect(candMsgs.body.data.conversationState.readOnlyNotice).toBe(RECRUITER_INACTIVE_NOTICE);

      const candSendBlocked = await candAgent
        .post(`/api/conversations/${convAId}/messages`)
        .send({ body: 'Should be blocked while inactive' });
      expect(candSendBlocked.status).toBe(403);
      expect(candSendBlocked.body.error.code).toBe('RECRUITER_NOT_ACTIVE');

      await Promise.all([noMsgPromise, noNotifPromise]);

      // Unrelated Company C conversation remains fully functional
      const candSendC = await candAgent
        .post(`/api/conversations/${convCId}/messages`)
        .send({ body: 'Still active at Company C' });
      expect(candSendC.status).toBe(201);
    } finally {
      recASocket.disconnect();
    }
  }, 20000);

  it('creates a separate conversation for Company B without restoring Company A access or merging histories', async () => {
    // Recruiter A joins Company B and is approved
    const joinB = await recAAgent.post(`/api/companies/${companyBId}/join`);
    await adminBAgent
      .patch(`/api/companies/${companyBId}/members/${joinB.body.data.membership.id}`)
      .send({ action: 'approve' });

    // Company A conversation MUST remain inaccessible to Recruiter A
    expect((await recAAgent.get(`/api/conversations/${convAId}/messages`)).status).toBe(403);
    expect((await recAAgent.get(`/api/conversations/${internalAId}/messages`)).status).toBe(403);

    // Contacting the SAME candidate from Company B creates a SEPARATE conversation
    const bRes = await recAAgent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: candId,
      applicationId: appBId,
    });
    expect(bRes.status).toBe(201);
    expect(bRes.body.data.created).toBe(true);
    convBId = bRes.body.data.conversation.id as string;
    expect(convBId).not.toBe(convAId);
    expect(bRes.body.data.conversation.companyId).toBe(companyBId);

    // Send message in Company B conversation
    await recAAgent
      .post(`/api/conversations/${convBId}/messages`)
      .send({ body: 'Hello from Company B' });

    // Recruiter A sees ONLY Company B's conversation, preview, and unread count
    const recAList = await recAAgent.get('/api/conversations');
    expect(recAList.status).toBe(200);
    const ids = (recAList.body.data.conversations as Array<{ id: string }>).map((c) => c.id);
    expect(ids).toEqual([convBId]);

    // Company A admin cannot access Company B conversation
    expect((await adminAAgent.get(`/api/conversations/${convBId}/messages`)).status).toBe(403);
    expect((await adminAAgent.patch(`/api/conversations/${convBId}/read`)).status).toBe(403);

    // Company B notification is visible while Company A notifications stay hidden
    const candBNotifTrigger = await candAgent
      .post(`/api/conversations/${convBId}/messages`)
      .send({ body: 'Notify Company B only' });
    expect(candBNotifTrigger.status).toBe(201);

    const recANotifsAtB = await recAAgent.get('/api/notifications');
    expect(recANotifsAtB.status).toBe(200);
    const notifRefIds = (
      recANotifsAtB.body.data.notifications as Array<{ referenceId: string | null }>
    ).map((n) => n.referenceId);
    expect(notifRefIds).toContain(convBId);
    expect(notifRefIds).not.toContain(convAId);
    expect(notifRefIds).not.toContain(internalAId);

    // read-all and delete-all must NOT touch hidden Company A notifications
    await recAAgent.patch('/api/notifications/read-all');
    await recAAgent.delete('/api/notifications');
    const dbCheck = getDb();
    const stillHiddenNotifs = await dbCheck
      .select()
      .from(notifications)
      .where(eq(notifications.userId, recAId));
    expect(stillHiddenNotifs.some((n) => n.referenceId === convAId)).toBe(true);
    expect(stillHiddenNotifs.some((n) => n.referenceId === internalAId)).toBe(true);

    // Candidate retains BOTH Company A (read-only) and Company B (active) histories separately
    const candList = await candAgent.get('/api/conversations');
    const candIds = (candList.body.data.conversations as Array<{ id: string }>).map((c) => c.id);
    expect(candIds).toContain(convAId);
    expect(candIds).toContain(convBId);

    const candBThread = (
      candList.body.data.conversations as Array<{ id: string; canSend: boolean; companyId: string }>
    ).find((c) => c.id === convBId);
    expect(candBThread?.canSend).toBe(true);
    expect(candBThread?.companyId).toBe(companyBId);

    // Company B recruiter can reply cleanly; Company A messages stay isolated
    const candBMsg = await candAgent
      .post(`/api/conversations/${convBId}/messages`)
      .send({ body: 'Reply to Company B' });
    expect(candBMsg.status).toBe(201);

    const bHist = await recAAgent.get(`/api/conversations/${convBId}/messages`);
    const bBodies = (bHist.body.data.messages as Array<{ body: string }>).map((m) => m.body);
    expect(bBodies).toEqual([
      'Hello from Company B',
      'Notify Company B only',
      'Reply to Company B',
    ]);

    // Recruiter A leaves Company B and rejoins Company A -> restores Company A history including message inserted while away
    const db = getDb();
    await db.insert(messages).values({
      conversationId: convAId,
      senderId: candId,
      body: 'Message present from absence period',
    });

    await adminBAgent.delete(`/api/companies/${companyBId}/members/${joinB.body.data.membership.id}`);
    const rejoinA = await recAAgent.post(`/api/companies/${companyAId}/join`);
    await adminAAgent
      .patch(`/api/companies/${companyAId}/members/${rejoinA.body.data.membership.id}`)
      .send({ action: 'approve' });

    const restoredA = await recAAgent.get(`/api/conversations/${convAId}/messages`);
    expect(restoredA.status).toBe(200);
    const aBodies = (restoredA.body.data.messages as Array<{ body: string }>).map((m) => m.body);
    expect(aBodies).toContain('Hello Recruiter A at Company A');
    expect(aBodies).toContain('Message present from absence period');

    // Company B is now inaccessible again
    expect((await recAAgent.get(`/api/conversations/${convBId}/messages`)).status).toBe(403);
  }, 25000);

  it('denies recruiters access to ambiguous cross-company conversations while keeping candidate read-only', async () => {
    const db = getDb();
    const pairKey = [candId, adminAId].sort().join(':');
    const [ambigConv] = await db
      .insert(conversations)
      .values({
        type: 'candidate_recruiter',
        companyId: companyAId,
        participantPairKey: pairKey,
      })
      .returning();
    ambiguousConvId = ambigConv.id;

    await db.insert(conversationParticipants).values([
      { conversationId: ambiguousConvId, userId: adminAId },
      { conversationId: ambiguousConvId, userId: candId },
    ]);
    // Link an application from Company B into a Company A conversation (simulating historical contamination)
    await db.insert(conversationApplications).values([
      { conversationId: ambiguousConvId, applicationId: appA1Id },
      { conversationId: ambiguousConvId, applicationId: appBId },
    ]);
    await db.insert(messages).values({
      conversationId: ambiguousConvId,
      senderId: adminAId,
      body: 'Ambiguous historical message',
    });

    // Admin A (even while active in Company A) is denied REST, list, and Socket.IO access
    const adminAList = await adminAAgent.get('/api/conversations');
    const adminAIds = (adminAList.body.data.conversations as Array<{ id: string }>).map((c) => c.id);
    expect(adminAIds).not.toContain(ambiguousConvId);

    const adminAMsgs = await adminAAgent.get(`/api/conversations/${ambiguousConvId}/messages`);
    expect(adminAMsgs.status).toBe(403);
    expect(adminAMsgs.body.error.code).toBe('CONVERSATION_AMBIGUOUS');

    const adminASend = await adminAAgent
      .post(`/api/conversations/${ambiguousConvId}/messages`)
      .send({ body: 'Blocked ambiguous send' });
    expect(adminASend.status).toBe(403);
    expect(adminASend.body.error.code).toBe('CONVERSATION_AMBIGUOUS');

    const adminATok = await adminAAgent.post('/api/auth/socket-token');
    const adminASocket = await connectClient(baseUrl, adminATok.body.data.token);
    try {
      const joinRes = await new Promise<{ ok: boolean }>((resolve) => {
        adminASocket.emit('conversation:join', ambiguousConvId, resolve);
      });
      expect(joinRes.ok).toBe(false);
    } finally {
      adminASocket.disconnect();
    }

    // Candidate retains read-only historical view with sending disabled
    const candMsgs = await candAgent.get(`/api/conversations/${ambiguousConvId}/messages`);
    expect(candMsgs.status).toBe(200);
    expect(candMsgs.body.data.messages[0].body).toBe('Ambiguous historical message');
    expect(candMsgs.body.data.conversationState.isReadOnly).toBe(true);
    expect(candMsgs.body.data.conversationState.readOnlyNotice).toBe(AMBIGUOUS_CONVERSATION_NOTICE);

    const candSend = await candAgent
      .post(`/api/conversations/${ambiguousConvId}/messages`)
      .send({ body: 'Blocked candidate ambiguous send' });
    expect(candSend.status).toBe(403);

    // Historical message & conversation rows were never deleted
    const persisted = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, ambiguousConvId));
    expect(persisted).toHaveLength(1);
  }, 20000);
});
