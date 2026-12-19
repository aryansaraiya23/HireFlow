import http from 'node:http';
import { eq, inArray, like } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { companies, users } from '../src/db/schema.js';
import { closeSocketServer, initSocketServer } from '../src/socket.js';
import { signAccessToken } from '../src/utils/jwt.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const REC_1_EMAIL = `m8s-rec1-${RUN_ID}@hireflow-m8s-test.local`;
const REC_2_EMAIL = `m8s-rec2-${RUN_ID}@hireflow-m8s-test.local`;
const REC_OTHER_EMAIL = `m8s-other-${RUN_ID}@hireflow-m8s-test.local`;
const CAND_EMAIL = `m8s-cand-${RUN_ID}@hireflow-m8s-test.local`;
const CAND_DEL_EMAIL = `m8s-del-${RUN_ID}@hireflow-m8s-test.local`;
const PASSWORD = 'StrongPassword123';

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

function waitForEvent<T>(socket: ClientSocket, event: string, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('M8 Phase 3: Socket.IO Real-Time Communication', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;
  let httpServer: http.Server;
  let baseUrl = '';

  const rec1Agent = request.agent(app);
  const rec2Agent = request.agent(app);
  const otherAgent = request.agent(app);
  const candAgent = request.agent(app);
  const delCandAgent = request.agent(app);

  let rec1Id = '';
  let rec2Id = '';
  let rec2MembershipId = '';
  let candId = '';
  let delCandId = '';
  let companyId = '';
  let otherCompanyId = '';
  let candRecConvId = '';
  let internalConvId = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test HTTP server');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const r1 = await rec1Agent.post('/api/auth/recruiter/register').send({
      fullName: 'Socket Recruiter 1',
      email: REC_1_EMAIL,
      password: PASSWORD,
    });
    rec1Id = r1.body.data.user.id;

    const r2 = await rec2Agent.post('/api/auth/recruiter/register').send({
      fullName: 'Socket Recruiter 2',
      email: REC_2_EMAIL,
      password: PASSWORD,
    });
    rec2Id = r2.body.data.user.id;

    await otherAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Socket Other Recruiter',
      email: REC_OTHER_EMAIL,
      password: PASSWORD,
    });

    const c1 = await candAgent.post('/api/auth/candidate/register').send({
      fullName: 'Socket Candidate',
      email: CAND_EMAIL,
      password: PASSWORD,
    });
    candId = c1.body.data.user.id;

    const cDel = await delCandAgent.post('/api/auth/candidate/register').send({
      fullName: 'Socket Deleted Candidate',
      email: CAND_DEL_EMAIL,
      password: PASSWORD,
    });
    delCandId = cDel.body.data.user.id;

    const comp = await rec1Agent.post('/api/companies').send({
      name: `M8 Socket Co ${RUN_ID}`,
      industry: 'Software',
      description: 'Company for Socket.IO real-time communication tests.',
    });
    companyId = comp.body.data.company.id;

    const j2 = await rec2Agent.post(`/api/companies/${companyId}/join`);
    rec2MembershipId = j2.body.data.membership.id;
    await rec1Agent
      .patch(`/api/companies/${companyId}/members/${rec2MembershipId}`)
      .send({ action: 'approve' });

    const otherComp = await otherAgent.post('/api/companies').send({
      name: `M8 Socket Other ${RUN_ID}`,
      industry: 'Fintech',
      description: 'Other company for unauthorized room join checks.',
    });
    otherCompanyId = otherComp.body.data.company.id;

    const cr = await candAgent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: rec1Id,
      companyId,
    });
    candRecConvId = cr.body.data.conversation.id;

    const ir = await rec1Agent.post('/api/conversations').send({
      type: 'recruiter_internal',
      recipientUserId: rec2Id,
    });
    internalConvId = ir.body.data.conversation.id;
  }, 25000);

  afterAll(async () => {
    try {
      await closeSocketServer();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      const db = getDb();
      const compIds = [companyId, otherCompanyId].filter(Boolean);
      if (compIds.length > 0) {
        await db.delete(companies).where(inArray(companies.id, compIds));
      }
      await db.delete(users).where(like(users.email, '%@hireflow-m8s-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('rejects missing, invalid, expired, wrong-purpose, and stale tokenVersion socket connections', async () => {
    await expect(connectClient(baseUrl, '')).rejects.toThrow();
    await expect(connectClient(baseUrl, 'not-a-jwt')).rejects.toThrow();

    const expiredToken = jwt.sign(
      { sub: candId, role: 'candidate', tv: 1, purpose: 'socket' },
      TEST_JWT_SECRET,
      { expiresIn: -10 },
    );
    await expect(connectClient(baseUrl, expiredToken)).rejects.toThrow();

    const restToken = signAccessToken({
      sub: candId,
      email: CAND_EMAIL,
      role: 'candidate',
      tv: 1,
    });
    await expect(connectClient(baseUrl, restToken)).rejects.toThrow();

    const staleTvToken = jwt.sign(
      { sub: candId, role: 'candidate', tv: 999, purpose: 'socket' },
      TEST_JWT_SECRET,
      { expiresIn: '60s' },
    );
    await expect(connectClient(baseUrl, staleTvToken)).rejects.toThrow();
  });

  it('enforces room authorization and delivers real-time message:new, notification:new, and conversation:read', async () => {
    const [candTokRes, recTokRes, otherTokRes] = await Promise.all([
      candAgent.post('/api/auth/socket-token'),
      rec1Agent.post('/api/auth/socket-token'),
      otherAgent.post('/api/auth/socket-token'),
    ]);

    const candSocket = await connectClient(baseUrl, candTokRes.body.data.token);
    const recSocket = await connectClient(baseUrl, recTokRes.body.data.token);
    const otherSocket = await connectClient(baseUrl, otherTokRes.body.data.token);

    try {
      // Unauthorized user cannot join conversation room
      const unauthJoin = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        otherSocket.emit('conversation:join', candRecConvId, resolve);
      });
      expect(unauthJoin.ok).toBe(false);

      // Authorized participants join conversation room
      const [candJoin, recJoin] = await Promise.all([
        new Promise<{ ok: boolean }>((resolve) => {
          candSocket.emit('conversation:join', candRecConvId, resolve);
        }),
        new Promise<{ ok: boolean }>((resolve) => {
          recSocket.emit('conversation:join', candRecConvId, resolve);
        }),
      ]);
      expect(candJoin.ok).toBe(true);
      expect(recJoin.ok).toBe(true);

      // Send message via REST -> real-time message:new & notification:new delivered
      const msgPromise = waitForEvent<{ conversationId: string; message: { body: string } }>(
        recSocket,
        'message:new',
      );
      const notifPromise = waitForEvent<{ notification: { title: string; body: string } }>(
        recSocket,
        'notification:new',
      );

      const postMsg = await candAgent
        .post(`/api/conversations/${candRecConvId}/messages`)
        .send({ body: 'Hello from Socket test!' });
      expect(postMsg.status).toBe(201);

      const [receivedMsg, receivedNotif] = await Promise.all([msgPromise, notifPromise]);
      expect(receivedMsg.conversationId).toBe(candRecConvId);
      expect(receivedMsg.message.body).toBe('Hello from Socket test!');
      expect(receivedNotif.notification.body).toBe('Hello from Socket test!');

      // Mark read via REST -> conversation:read emitted
      const readPromise = waitForEvent<{ conversationId: string; userId: string }>(
        candSocket,
        'conversation:read',
      );
      const readRes = await rec1Agent.patch(`/api/conversations/${candRecConvId}/read`);
      expect(readRes.status).toBe(200);

      const receivedRead = await readPromise;
      expect(receivedRead.conversationId).toBe(candRecConvId);
      expect(receivedRead.userId).toBe(rec1Id);

      // Disconnect & reconnect: offline messages are persisted and fetched on reconnect
      recSocket.disconnect();
      await candAgent
        .post(`/api/conversations/${candRecConvId}/messages`)
        .send({ body: 'Offline message persisted' });

      const recTokRes2 = await rec1Agent.post('/api/auth/socket-token');
      const recSocket2 = await connectClient(baseUrl, recTokRes2.body.data.token);
      recSocket2.disconnect();

      const history = await rec1Agent.get(`/api/conversations/${candRecConvId}/messages`);
      const bodies = (history.body.data.messages as Array<{ body: string }>).map((m) => m.body);
      expect(bodies).toContain('Offline message persisted');
    } finally {
      candSocket.disconnect();
      recSocket.disconnect();
      otherSocket.disconnect();
    }
  }, 15000);

  it('disconnects deleted users, blocks deleted-user tokens, and revokes internal room access on member removal', async () => {
    const delTokRes = await delCandAgent.post('/api/auth/socket-token');
    const delToken = delTokRes.body.data.token as string;
    const delSocket = await connectClient(baseUrl, delToken);

    const disconnectPromise = new Promise<void>((resolve) => {
      delSocket.once('disconnect', () => resolve());
    });

    const delRes = await delCandAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: PASSWORD,
    });
    expect(delRes.status).toBe(200);
    await disconnectPromise;

    // Deleted user cannot reconnect with previously issued socket token
    await expect(connectClient(baseUrl, delToken)).rejects.toThrow();

    // Verify deleted user row is gone
    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.id, delCandId));
    expect(rows).toHaveLength(0);

    // Removed recruiter cannot join internal conversation room
    const rec2TokRes = await rec2Agent.post('/api/auth/socket-token');
    const rec2Socket = await connectClient(baseUrl, rec2TokRes.body.data.token);

    try {
      const joinBefore = await new Promise<{ ok: boolean }>((resolve) => {
        rec2Socket.emit('conversation:join', internalConvId, resolve);
      });
      expect(joinBefore.ok).toBe(true);

      const remRes = await rec1Agent.delete(
        `/api/companies/${companyId}/members/${rec2MembershipId}`,
      );
      expect(remRes.status).toBe(200);

      const joinAfter = await new Promise<{ ok: boolean }>((resolve) => {
        rec2Socket.emit('conversation:join', internalConvId, resolve);
      });
      expect(joinAfter.ok).toBe(false);
    } finally {
      rec2Socket.disconnect();
    }
  }, 15000);

  it('cleans up conversations and revokes messaging sessions when sole-recruiter company is deleted', async () => {
    const candTokRes = await candAgent.post('/api/auth/socket-token');
    const rec1TokRes = await rec1Agent.post('/api/auth/socket-token');
    const candSocket = await connectClient(baseUrl, candTokRes.body.data.token);
    const rec1Socket = await connectClient(baseUrl, rec1TokRes.body.data.token);

    try {
      const joinRes = await new Promise<{ ok: boolean }>((resolve) => {
        candSocket.emit('conversation:join', candRecConvId, resolve);
      });
      expect(joinRes.ok).toBe(true);

      const recDisconnectPromise = new Promise<void>((resolve) => {
        rec1Socket.once('disconnect', () => resolve());
      });

      // rec1 is now the sole active member (rec2 was removed in previous test) -> deletes company
      const delRes = await rec1Agent.delete('/api/auth/account').send({
        confirmation: 'DELETE',
        password: PASSWORD,
      });
      expect(delRes.status).toBe(200);
      await recDisconnectPromise;

      // Candidate's conversation is cascade-deleted and no longer accessible
      const msgsAfter = await candAgent.get(`/api/conversations/${candRecConvId}/messages`);
      expect(msgsAfter.status).toBe(404);

      const listAfter = await candAgent.get('/api/conversations');
      expect(listAfter.status).toBe(200);
      const idsAfter = (listAfter.body.data.conversations as Array<{ id: string }>).map((c) => c.id);
      expect(idsAfter).not.toContain(candRecConvId);

      // Re-joining deleted conversation room fails
      const joinAfter = await new Promise<{ ok: boolean }>((resolve) => {
        candSocket.emit('conversation:join', candRecConvId, resolve);
      });
      expect(joinAfter.ok).toBe(false);
    } finally {
      candSocket.disconnect();
      rec1Socket.disconnect();
    }
  }, 15000);
});
