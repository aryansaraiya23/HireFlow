import http from 'node:http';
import { and, eq, inArray, like } from 'drizzle-orm';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { applications, companies, jobs, notifications, users } from '../src/db/schema.js';
import { closeSocketServer, initSocketServer } from '../src/socket.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const PASSWORD = 'StrongPassword123';

const EMAILS = {
  adminA: `appnotif-admin-a-${RUN_ID}@hireflow-appnotif-test.local`,
  recA: `appnotif-rec-a-${RUN_ID}@hireflow-appnotif-test.local`,
  recB: `appnotif-rec-b-${RUN_ID}@hireflow-appnotif-test.local`,
  cand: `appnotif-cand-${RUN_ID}@hireflow-appnotif-test.local`,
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

function waitForEvent<T>(socket: ClientSocket, event: string, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function expectNoEvent(socket: ClientSocket, event: string, waitMs = 400): Promise<void> {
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

describe('Application Notification Membership Security', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;
  let httpServer: http.Server;
  let baseUrl = '';

  const adminAAgent = request.agent(app);
  const recAAgent = request.agent(app);
  const recBAgent = request.agent(app);
  const candAgent = request.agent(app);

  let recAId = '';
  let recAMembershipId = '';
  let companyAId = '';
  let companyBId = '';
  let jobA1Id = '';
  let jobA2Id = '';
  let jobBId = '';
  let appA1Id = '';
  let appBId = '';
  let candStatusNotifId = '';
  let recAHistAppA1NotifId = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test HTTP server');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const [, ra, ,] = await Promise.all([
      adminAAgent.post('/api/auth/recruiter/register').send({
        fullName: 'AppNotif Admin A',
        email: EMAILS.adminA,
        password: PASSWORD,
      }),
      recAAgent.post('/api/auth/recruiter/register').send({
        fullName: 'AppNotif Recruiter A',
        email: EMAILS.recA,
        password: PASSWORD,
      }),
      recBAgent.post('/api/auth/recruiter/register').send({
        fullName: 'AppNotif Admin B',
        email: EMAILS.recB,
        password: PASSWORD,
      }),
      candAgent.post('/api/auth/candidate/register').send({
        fullName: 'AppNotif Candidate',
        email: EMAILS.cand,
        password: PASSWORD,
      }),
    ]);
    recAId = ra.body.data.user.id;

    // Create Company A (Admin A + Recruiter A) and Company B (Admin B)
    const [coA, coB] = await Promise.all([
      adminAAgent.post('/api/companies').send({
        name: `AppNotif Co A ${RUN_ID}`,
        industry: 'Software',
        description: 'Company A for application notification security tests.',
      }),
      recBAgent.post('/api/companies').send({
        name: `AppNotif Co B ${RUN_ID}`,
        industry: 'Fintech',
        description: 'Company B for cross-company notification visibility tests.',
      }),
    ]);
    companyAId = coA.body.data.company.id;
    companyBId = coB.body.data.company.id;

    const joinA = await recAAgent.post(`/api/companies/${companyAId}/join`);
    recAMembershipId = joinA.body.data.membership.id;
    await adminAAgent
      .patch(`/api/companies/${companyAId}/members/${recAMembershipId}`)
      .send({ action: 'approve' });

    await candAgent.put('/api/profiles/candidate/me').send({
      fullName: 'AppNotif Candidate',
      location: 'Bengaluru',
      summary: 'Candidate testing application notification delivery and visibility.',
      skills: ['TypeScript', 'PostgreSQL'],
      education: [],
      experience: [],
    });

    const [jA1, jA2, jB] = await Promise.all([
      adminAAgent.post('/api/jobs').send({
        title: `AppNotif Job A1 ${RUN_ID}`,
        description: 'First job at Company A for historical notification testing.',
        location: 'Remote',
        skillsRequired: ['TypeScript'],
      }),
      adminAAgent.post('/api/jobs').send({
        title: `AppNotif Job A2 ${RUN_ID}`,
        description: 'Second job at Company A for post-removal delivery testing.',
        location: 'Remote',
        skillsRequired: ['PostgreSQL'],
      }),
      recBAgent.post('/api/jobs').send({
        title: `AppNotif Job B1 ${RUN_ID}`,
        description: 'Job at Company B for active company notification testing.',
        location: 'Remote',
        skillsRequired: ['TypeScript'],
      }),
    ]);

    jobA1Id = jA1.body.data.job.id;
    jobA2Id = jA2.body.data.job.id;
    jobBId = jB.body.data.job.id;

    await Promise.all([
      adminAAgent.patch(`/api/jobs/${jobA1Id}/publish`),
      adminAAgent.patch(`/api/jobs/${jobA2Id}/publish`),
      recBAgent.patch(`/api/jobs/${jobBId}/publish`),
    ]);

    // While Recruiter A is active, candidate applies to Job A1 -> creates historical application_update notification
    const a1Res = await candAgent.post('/api/applications').send({ jobId: jobA1Id });
    expect(a1Res.status).toBe(201);
    appA1Id = a1Res.body.data.application.id;

    // Status update notifies candidate (must stay visible to candidate even after Recruiter A leaves)
    const statusRes = await adminAAgent
      .patch(`/api/applications/${appA1Id}/status`)
      .send({ status: 'shortlisted', expectedVersion: 1 });
    expect(statusRes.status).toBe(200);

    const db = getDb();
    const [recANotif] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, recAId),
          eq(notifications.type, 'application_update'),
          eq(notifications.referenceId, appA1Id),
        ),
      )
      .limit(1);
    expect(recANotif).toBeDefined();
    recAHistAppA1NotifId = recANotif.id;

    const [candNotif] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.type, 'application_update'),
          eq(notifications.referenceId, appA1Id),
          eq(notifications.linkPath, '/candidate/applications'),
        ),
      )
      .limit(1);
    expect(candNotif).toBeDefined();
    candStatusNotifId = candNotif.id;
  }, 30000);

  afterAll(async () => {
    try {
      await closeSocketServer();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      const db = getDb();
      const compIds = [companyAId, companyBId].filter(Boolean);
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
      await db.delete(users).where(like(users.email, '%@hireflow-appnotif-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('delivers new application_update notifications and Socket.IO events only to active recruiters after member removal', async () => {
    const [adminTok, recATok] = await Promise.all([
      adminAAgent.post('/api/auth/socket-token'),
      recAAgent.post('/api/auth/socket-token'),
    ]);
    const adminSocket = await connectClient(baseUrl, adminTok.body.data.token);
    const recASocket = await connectClient(baseUrl, recATok.body.data.token);

    try {
      // Remove Recruiter A through the normal company-member removal flow
      const remRes = await adminAAgent.delete(
        `/api/companies/${companyAId}/members/${recAMembershipId}`,
      );
      expect(remRes.status).toBe(200);

      // Submit a new application to Job A2
      const adminNotifPromise = waitForEvent<{
        notification: { type: string; referenceId: string };
      }>(adminSocket, 'notification:new');
      const noRecANotifPromise = expectNoEvent(recASocket, 'notification:new');

      const appA2Res = await candAgent.post('/api/applications').send({ jobId: jobA2Id });
      expect(appA2Res.status).toBe(201);
      const appA2Id = appA2Res.body.data.application.id as string;

      // Active Admin A receives Socket.IO event
      const receivedAdminNotif = await adminNotifPromise;
      expect(receivedAdminNotif.notification.type).toBe('application_update');
      expect(receivedAdminNotif.notification.referenceId).toBe(appA2Id);

      // Removed Recruiter A receives NO Socket.IO event
      await noRecANotifPromise;

      // Verify in PostgreSQL: NO notification row created for removed Recruiter A on Job A2
      const db = getDb();
      const recANewNotifs = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, recAId),
            eq(notifications.type, 'application_update'),
            eq(notifications.referenceId, appA2Id),
          ),
        );
      expect(recANewNotifs).toHaveLength(0);

      // Also verify withdrawal notifies ONLY active Admin A, not removed Recruiter A
      const adminWithdrawPromise = waitForEvent<{
        notification: { type: string; referenceId: string; title: string };
      }>(adminSocket, 'notification:new');
      const noRecAWithdrawPromise = expectNoEvent(recASocket, 'notification:new');

      const withdrawRes = await candAgent
        .patch(`/api/applications/${appA2Id}/withdraw`)
        .send({ expectedVersion: 1, note: 'Withdrawing test app' });
      expect(withdrawRes.status).toBe(200);

      const receivedWithdraw = await adminWithdrawPromise;
      expect(receivedWithdraw.notification.referenceId).toBe(appA2Id);
      expect(receivedWithdraw.notification.title).toContain('Withdrawn');
      await noRecAWithdrawPromise;

      const recAWithdrawRows = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, recAId),
            eq(notifications.referenceId, appA2Id),
          ),
        );
      expect(recAWithdrawRows).toHaveLength(0);
    } finally {
      adminSocket.disconnect();
      recASocket.disconnect();
    }
  }, 20000);

  it('hides historical Company A application_update notifications from removed recruiter across all notification endpoints without deleting them', async () => {
    // Removed Recruiter A cannot see Company A historical application_update notification in list/previews/pagination/unreadCount
    const listRes = await recAAgent.get('/api/notifications?page=1&limit=20');
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.notifications).toHaveLength(0);
    expect(listRes.body.data.pagination.total).toBe(0);
    expect(listRes.body.data.unreadCount).toBe(0);

    // Direct read-by-ID and delete-by-ID are denied with 403
    expect((await recAAgent.patch(`/api/notifications/${recAHistAppA1NotifId}/read`)).status).toBe(
      403,
    );
    expect((await recAAgent.delete(`/api/notifications/${recAHistAppA1NotifId}`)).status).toBe(403);

    // read-all and delete-all must NOT modify or delete the hidden notification
    const readAllRes = await recAAgent.patch('/api/notifications/read-all');
    expect(readAllRes.status).toBe(200);
    expect(readAllRes.body.data.markedCount).toBe(0);

    const delAllRes = await recAAgent.delete('/api/notifications');
    expect(delAllRes.status).toBe(200);
    expect(delAllRes.body.data.deletedCount).toBe(0);

    // Verify historical row is still untouched and unread in PostgreSQL
    const db = getDb();
    const [persisted] = await db
      .select()
      .from(notifications)
      .where(eq(notifications.id, recAHistAppA1NotifId));
    expect(persisted).toBeDefined();
    expect(persisted.isRead).toBe(false);

    // Candidate's own application_update notification remains visible and untouched
    const candNotifs = await candAgent.get('/api/notifications');
    expect(candNotifs.status).toBe(200);
    const candIds = (candNotifs.body.data.notifications as Array<{ id: string }>).map((n) => n.id);
    expect(candIds).toContain(candStatusNotifId);
  }, 15000);

  it('keeps other active company notifications visible and restores historical notifications when re-added', async () => {
    // Recruiter A joins Company B and is approved
    const joinB = await recAAgent.post(`/api/companies/${companyBId}/join`);
    const membershipBId = joinB.body.data.membership.id as string;
    await recBAgent
      .patch(`/api/companies/${companyBId}/members/${membershipBId}`)
      .send({ action: 'approve' });

    // Candidate applies to Company B job -> creates Company B notification for Recruiter A
    const appBRes = await candAgent.post('/api/applications').send({ jobId: jobBId });
    expect(appBRes.status).toBe(201);
    appBId = appBRes.body.data.application.id;

    // Recruiter A sees Company B notification, NOT Company A's historical notification
    const atBList = await recAAgent.get('/api/notifications');
    expect(atBList.status).toBe(200);
    const atBRefs = (
      atBList.body.data.notifications as Array<{ referenceId: string | null }>
    ).map((n) => n.referenceId);
    expect(atBRefs).toContain(appBId);
    expect(atBRefs).not.toContain(appA1Id);
    expect(atBList.body.data.unreadCount).toBe(1);

    // Remove from Company B and re-add to Company A -> Company A notification is restored, Company B is hidden
    await recBAgent.delete(`/api/companies/${companyBId}/members/${membershipBId}`);
    const rejoinA = await recAAgent.post(`/api/companies/${companyAId}/join`);
    await adminAAgent
      .patch(`/api/companies/${companyAId}/members/${rejoinA.body.data.membership.id}`)
      .send({ action: 'approve' });

    const backAtAList = await recAAgent.get('/api/notifications');
    expect(backAtAList.status).toBe(200);
    const backAtARefs = (
      backAtAList.body.data.notifications as Array<{ referenceId: string | null }>
    ).map((n) => n.referenceId);
    expect(backAtARefs).toContain(appA1Id);
    expect(backAtARefs).not.toContain(appBId);
  }, 20000);
});
