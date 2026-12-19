import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, like } from 'drizzle-orm';
import { io as ioClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { applications, companies, jobs, notifications, users } from '../src/db/schema.js';
import { closeSocketServer, initSocketServer } from '../src/socket.js';

const TEST_JWT_SECRET =
  'm9_pipeline_audit_test_secret_with_sufficient_entropy_1234567890abcdef1234567890abcdef';
const PASSWORD = 'StrongPassword123!';

function connectClient(baseUrl: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connect timeout'));
    }, 5000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

describe('M9 Phase 2: Application Pipeline & Audit Trail', () => {
  const app = createApp();
  let httpServer: http.Server;
  let baseUrl = '';

  const cand1Agent = request.agent(app);
  const cand2Agent = request.agent(app);
  const rec1Agent = request.agent(app);
  const rec2Agent = request.agent(app);
  const pendingRecAgent = request.agent(app);
  const otherRecAgent = request.agent(app);

  let cand1Id = '';
  let rec1Id = '';
  let rec2Id = '';
  let companyId = '';
  let otherCompanyId = '';
  let jobId = '';
  let job2Id = '';
  let job3Id = '';

  let originalJwtSecret: string | undefined;

  beforeAll(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const db = getDb();
    await db.delete(users).where(like(users.email, '%@hireflow-m9-test.local'));

    // Register candidates & recruiters
    const c1 = await cand1Agent.post('/api/auth/candidate/register').send({
      fullName: 'M9 Candidate One',
      email: 'cand1@hireflow-m9-test.local',
      password: PASSWORD,
    });
    cand1Id = c1.body.data.user.id;

    await cand2Agent.post('/api/auth/candidate/register').send({
      fullName: 'M9 Candidate Two',
      email: 'cand2@hireflow-m9-test.local',
      password: PASSWORD,
    });

    const r1 = await rec1Agent.post('/api/auth/recruiter/register').send({
      fullName: 'M9 Recruiter Creator',
      email: 'rec1@hireflow-m9-test.local',
      password: PASSWORD,
    });
    rec1Id = r1.body.data.user.id;

    const r2 = await rec2Agent.post('/api/auth/recruiter/register').send({
      fullName: 'M9 Recruiter Teammate',
      email: 'rec2@hireflow-m9-test.local',
      password: PASSWORD,
    });
    rec2Id = r2.body.data.user.id;

    await pendingRecAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M9 Pending Recruiter',
      email: 'pending@hireflow-m9-test.local',
      password: PASSWORD,
    });

    await otherRecAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M9 Other Recruiter',
      email: 'other@hireflow-m9-test.local',
      password: PASSWORD,
    });

    // Complete candidate 1 profile
    const profRes = await cand1Agent.post('/api/profiles/candidate/me').send({
      fullName: 'M9 Candidate One',
      location: 'Bengaluru',
      summary: 'Full-stack TypeScript engineer with production PostgreSQL experience.',
      skills: ['TypeScript', 'PostgreSQL', 'React'],
      education: [],
      experience: [],
    });
    expect(profRes.status).toBe(201);

    // Create main company (rec1 admin, rec2 active member, pendingRec pending)
    const compRes = await rec1Agent.post('/api/companies').send({
      name: 'M9 Pipeline Corp',
      industry: 'Software',
      description: 'Testing application pipeline and audit trail.',
      headquarters: 'Bengaluru',
    });
    companyId = compRes.body.data.company.id;

    const join2 = await rec2Agent.post(`/api/companies/${companyId}/join`);
    await rec1Agent
      .patch(`/api/companies/${companyId}/members/${join2.body.data.membership.id}`)
      .send({ action: 'approve' });

    await pendingRecAgent.post(`/api/companies/${companyId}/join`);

    const otherCompRes = await otherRecAgent.post('/api/companies').send({
      name: 'M9 Rival Corp',
      industry: 'Fintech',
      description: 'Cross-company isolation test.',
    });
    otherCompanyId = otherCompRes.body.data.company.id;

    // Publish 3 jobs by rec1
    const j1 = await rec1Agent.post('/api/jobs').send({
      title: 'Backend Engineer',
      description: 'Build reliable backend APIs and data pipelines in TypeScript.',
      location: 'Bengaluru',
      workMode: 'hybrid',
      employmentType: 'full_time',
      experienceMinYears: 2,
      totalVacancies: 2,
      skillsRequired: ['TypeScript', 'PostgreSQL'],
    });
    jobId = j1.body.data.job.id;
    await rec1Agent.patch(`/api/jobs/${jobId}/publish`);

    const j2 = await rec1Agent.post('/api/jobs').send({
      title: 'Platform Engineer',
      description: 'Scale PostgreSQL and real-time systems across HireFlow.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'full_time',
      experienceMinYears: 3,
      totalVacancies: 1,
      skillsRequired: ['Node.js', 'PostgreSQL'],
    });
    job2Id = j2.body.data.job.id;
    await rec1Agent.patch(`/api/jobs/${job2Id}/publish`);

    const j3 = await rec1Agent.post('/api/jobs').send({
      title: 'Frontend Engineer',
      description: 'Build accessible React and Tailwind interfaces for candidates.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'full_time',
      experienceMinYears: 1,
      totalVacancies: 1,
      skillsRequired: ['React', 'TypeScript'],
    });
    job3Id = j3.body.data.job.id;
    await rec1Agent.patch(`/api/jobs/${job3Id}/publish`);
  }, 30000);

  afterAll(async () => {
    try {
      const db = getDb();
      const compIds = [companyId, otherCompanyId].filter(Boolean);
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
      await db.delete(users).where(like(users.email, '%@hireflow-m9-test.local'));
    } finally {
      await closeSocketServer();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('creates initial audit entry on apply, exposes version, runs full pipeline by teammate recruiter, and emits post-commit notifications', async () => {
    const tokRes = await cand1Agent.post('/api/auth/socket-token');
    const candSocket = await connectClient(baseUrl, tokRes.body.data.token);

    try {
      const applyRes = await cand1Agent.post('/api/applications').send({ jobId });
      expect(applyRes.status).toBe(201);
      const appId = applyRes.body.data.application.id as string;
      expect(applyRes.body.data.application.status).toBe('applied');
      expect(applyRes.body.data.application.version).toBe(1);

      // GET /api/applications/me includes version
      const meRes = await cand1Agent.get('/api/applications/me');
      expect(meRes.status).toBe(200);
      const myApp = (meRes.body.data.applications as Array<{ id: string; version: number }>).find(
        (a) => a.id === appId,
      );
      expect(myApp?.version).toBe(1);

      // GET /api/jobs/:jobId/applications includes version
      const applicantsRes = await rec2Agent.get(`/api/jobs/${jobId}/applications`);
      expect(applicantsRes.status).toBe(200);
      expect(applicantsRes.body.data.applications[0].version).toBe(1);

      // Invalid transition (applied -> interviewing) rejected
      const skipRes = await rec2Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'interviewing', expectedVersion: 1 });
      expect(skipRes.status).toBe(409);
      expect(skipRes.body.error.code).toBe('INVALID_STATUS_TRANSITION');

      // Listen for real-time notification when rec2 (non-creator active teammate) shortlists
      const notifPromise = new Promise<{ notification: { type: string; title: string } }>(
        (resolve) => {
          candSocket.once('notification:new', resolve);
        },
      );

      const s1 = await rec2Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'shortlisted', expectedVersion: 1, note: 'Strong backend skills' });
      expect(s1.status).toBe(200);
      expect(s1.body.data.application.status).toBe('shortlisted');
      expect(s1.body.data.application.version).toBe(2);

      const realTimeNotif = await notifPromise;
      expect(realTimeNotif.notification.type).toBe('application_update');
      expect(realTimeNotif.notification.title).toContain('Shortlisted');

      // Shortlisted -> Interviewing -> Offered (using rec1)
      const s2 = await rec1Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'interviewing', expectedVersion: 2 });
      expect(s2.status).toBe(200);
      expect(s2.body.data.application.version).toBe(3);

      const s3 = await rec2Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'offered', expectedVersion: 3, note: 'Offer extended' });
      expect(s3.status).toBe(200);
      expect(s3.body.data.application.status).toBe('offered');
      expect(s3.body.data.application.version).toBe(4);

      // Terminal outcome: offered cannot transition to rejected by recruiter
      const afterOffered = await rec1Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'rejected', expectedVersion: 4 });
      expect(afterOffered.status).toBe(409);

      // Audit history records all 4 entries chronologically with exact actors
      const histRes = await cand1Agent.get(`/api/applications/${appId}/history`);
      expect(histRes.status).toBe(200);
      const history = histRes.body.data.history as Array<{
        previousStatus: string | null;
        newStatus: string;
        note: string | null;
        changedBy: { id: string } | null;
      }>;
      expect(history).toHaveLength(4);
      expect(history.map((h) => [h.previousStatus, h.newStatus])).toEqual([
        [null, 'applied'],
        ['applied', 'shortlisted'],
        ['shortlisted', 'interviewing'],
        ['interviewing', 'offered'],
      ]);
      expect(history[0].changedBy?.id).toBe(cand1Id);
      expect(history[1].changedBy?.id).toBe(rec2Id);
      expect(history[1].note).toBe('Strong backend skills');
      expect(history[2].changedBy?.id).toBe(rec1Id);
      expect(history[3].changedBy?.id).toBe(rec2Id);

      // Candidate CAN withdraw after an offer (notifies active recruiters)
      const withdrawOffered = await cand1Agent
        .patch(`/api/applications/${appId}/withdraw`)
        .send({ expectedVersion: 4, note: 'Declined offer' });
      expect(withdrawOffered.status).toBe(200);
      expect(withdrawOffered.body.data.application.status).toBe('withdrawn');
      expect(withdrawOffered.body.data.application.version).toBe(5);

      // Persisted notifications: 2 on apply (rec1, rec2) + 3 on status updates (cand1) + 2 on withdraw (rec1, rec2)
      const db = getDb();
      const dbNotifs = await db
        .select()
        .from(notifications)
        .where(eq(notifications.referenceId, appId));
      expect(dbNotifs).toHaveLength(7);
      expect(dbNotifs.filter((n) => n.userId === cand1Id)).toHaveLength(3);
      expect(dbNotifs.filter((n) => n.userId === rec1Id)).toHaveLength(2);
      expect(dbNotifs.filter((n) => n.userId === rec2Id)).toHaveLength(2);
    } finally {
      candSocket.disconnect();
    }
  }, 20000);

  it('prevents concurrent status overwrites with expectedVersion + FOR UPDATE and enforces authorization', async () => {
    const applyRes = await cand1Agent.post('/api/applications').send({ jobId: job2Id });
    expect(applyRes.status).toBe(201);
    const appId = applyRes.body.data.application.id as string;

    // Pending recruiter, cross-company recruiter, and candidate are blocked from updating status
    const pendingRes = await pendingRecAgent
      .patch(`/api/applications/${appId}/status`)
      .send({ status: 'shortlisted', expectedVersion: 1 });
    expect(pendingRes.status).toBe(403);

    const otherRes = await otherRecAgent
      .patch(`/api/applications/${appId}/status`)
      .send({ status: 'shortlisted', expectedVersion: 1 });
    expect(otherRes.status).toBe(403);

    const candUpdateRes = await cand1Agent
      .patch(`/api/applications/${appId}/status`)
      .send({ status: 'shortlisted', expectedVersion: 1 });
    expect(candUpdateRes.status).toBe(403);

    // Other candidate & cross-company recruiter blocked from viewing audit history
    expect((await cand2Agent.get(`/api/applications/${appId}/history`)).status).toBe(403);
    expect((await otherRecAgent.get(`/api/applications/${appId}/history`)).status).toBe(403);
    expect((await pendingRecAgent.get(`/api/applications/${appId}/history`)).status).toBe(403);

    // Concurrent updates with same expectedVersion=1 -> exactly one 200, one 409 VERSION_CONFLICT
    const [u1, u2] = await Promise.all([
      rec1Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'shortlisted', expectedVersion: 1 }),
      rec2Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'rejected', expectedVersion: 1 }),
    ]);
    expect([u1.status, u2.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const conflictRes = u1.status === 409 ? u1 : u2;
    expect(conflictRes.body.error.code).toBe('VERSION_CONFLICT');

    // Failed concurrent transaction produced zero extra audit entries or notifications (only 2 apply notifs + 1 winning transition notif)
    const histAfterConflict = await rec1Agent.get(`/api/applications/${appId}/history`);
    expect(histAfterConflict.body.data.history).toHaveLength(2);
    const db = getDb();
    const notifsAfterConflict = await db
      .select()
      .from(notifications)
      .where(eq(notifications.referenceId, appId));
    expect(notifsAfterConflict).toHaveLength(3);

    // If the winning transition was shortlisted, verify recruiter rejection flow + notification + mark-as-read
    const winningApp = (u1.status === 200 ? u1 : u2).body.data.application as {
      status: string;
      version: number;
    };
    if (winningApp.status === 'shortlisted') {
      const rejRes = await rec2Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'rejected', expectedVersion: winningApp.version, note: 'Role filled' });
      expect(rejRes.status).toBe(200);
      expect(rejRes.body.data.application.status).toBe('rejected');

      // Terminal state: rejected cannot transition further
      const afterRej = await rec1Agent
        .patch(`/api/applications/${appId}/status`)
        .send({ status: 'interviewing', expectedVersion: rejRes.body.data.application.version });
      expect(afterRej.status).toBe(409);

      const rejHist = await cand1Agent.get(`/api/applications/${appId}/history`);
      expect(rejHist.body.data.history).toHaveLength(3);
      expect(rejHist.body.data.history[2].newStatus).toBe('rejected');

      // Candidate sees persisted application_update notification and can mark it read
      const candNotifs = await cand1Agent.get('/api/notifications?unreadOnly=true');
      expect(candNotifs.status).toBe(200);
      const rejNotif = (
        candNotifs.body.data.notifications as Array<{
          id: string;
          type: string;
          referenceId: string | null;
          linkPath: string | null;
        }>
      ).find((n) => n.referenceId === appId && n.type === 'application_update');
      expect(rejNotif).toBeDefined();
      expect(rejNotif!.linkPath).toBe('/candidate/applications');

      const markReadRes = await cand1Agent.patch(`/api/notifications/${rejNotif!.id}/read`);
      expect(markReadRes.status).toBe(200);
      expect(markReadRes.body.data.notification.isRead).toBe(true);
    }
  }, 15000);

  it('supports candidate withdrawal with version locking, triggers no notifications, and blocks recruiter updates after withdrawal', async () => {
    const applyRes = await cand1Agent.post('/api/applications').send({ jobId: job3Id });
    expect(applyRes.status).toBe(201);
    const appId = applyRes.body.data.application.id as string;

    // Shortlist first (version -> 2, creates 1 notification)
    const shortlistRes = await rec1Agent
      .patch(`/api/applications/${appId}/status`)
      .send({ status: 'shortlisted', expectedVersion: 1 });
    expect(shortlistRes.status).toBe(200);

    // Other candidate cannot withdraw
    const otherWithdraw = await cand2Agent
      .patch(`/api/applications/${appId}/withdraw`)
      .send({ expectedVersion: 2 });
    expect(otherWithdraw.status).toBe(403);

    // Stale version on withdraw returns 409 VERSION_CONFLICT
    const staleWithdraw = await cand1Agent
      .patch(`/api/applications/${appId}/withdraw`)
      .send({ expectedVersion: 1 });
    expect(staleWithdraw.status).toBe(409);
    expect(staleWithdraw.body.error.code).toBe('VERSION_CONFLICT');

    // Valid withdraw from shortlisted
    const withdrawRes = await cand1Agent
      .patch(`/api/applications/${appId}/withdraw`)
      .send({ expectedVersion: 2, note: 'Accepted another opportunity' });
    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.data.application.status).toBe('withdrawn');
    expect(withdrawRes.body.data.application.version).toBe(3);

    // Withdrawal notifies active recruiters (2 apply + 1 shortlist + 2 withdraw = 5)
    const db = getDb();
    const notifsForApp = await db
      .select()
      .from(notifications)
      .where(eq(notifications.referenceId, appId));
    expect(notifsForApp).toHaveLength(5);

    // Recruiter cannot update a withdrawn application
    const recAfterWithdraw = await rec1Agent
      .patch(`/api/applications/${appId}/status`)
      .send({ status: 'interviewing', expectedVersion: 3 });
    expect(recAfterWithdraw.status).toBe(409);
    expect(recAfterWithdraw.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    // Recruiter can close and reopen a job posting
    const closeJobRes = await rec1Agent.patch(`/api/jobs/${job3Id}/close`);
    expect(closeJobRes.status).toBe(200);
    expect(closeJobRes.body.data.job.status).toBe('closed');

    const reopenJobRes = await rec1Agent.patch(`/api/jobs/${job3Id}/publish`);
    expect(reopenJobRes.status).toBe(200);
    expect(reopenJobRes.body.data.job.status).toBe('open');
    expect(reopenJobRes.body.data.job.closedAt).toBeNull();
  }, 15000);
});
