import { inArray, like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { applications, companies, jobs, users } from '../src/db/schema.js';
import { verifyAccessToken, verifySocketToken } from '../src/utils/jwt.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const REC_1_EMAIL = `m8-rec1-${RUN_ID}@hireflow-m8-test.local`;
const REC_2_EMAIL = `m8-rec2-${RUN_ID}@hireflow-m8-test.local`;
const REC_PENDING_EMAIL = `m8-pending-${RUN_ID}@hireflow-m8-test.local`;
const REC_OTHER_EMAIL = `m8-other-${RUN_ID}@hireflow-m8-test.local`;
const CAND_1_EMAIL = `m8-cand1-${RUN_ID}@hireflow-m8-test.local`;
const CAND_2_EMAIL = `m8-cand2-${RUN_ID}@hireflow-m8-test.local`;
const PASSWORD = 'StrongPassword123';

describe('M8 Phase 2: Messaging & Notifications REST APIs', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const rec1Agent = request.agent(app);
  const rec2Agent = request.agent(app);
  const pendingAgent = request.agent(app);
  const otherRecAgent = request.agent(app);
  const cand1Agent = request.agent(app);
  const cand2Agent = request.agent(app);

  let rec1Id = '';
  let rec2Id = '';
  let pendingId = '';
  let otherRecId = '';
  let cand1Id = '';
  let companyId = '';
  let companySlug = '';
  let otherCompanyId = '';
  let jobId = '';
  let applicationId = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    const r1 = await rec1Agent.post('/api/auth/recruiter/register').send({
      fullName: 'M8 Recruiter One',
      email: REC_1_EMAIL,
      password: PASSWORD,
    });
    rec1Id = r1.body.data.user.id;

    const r2 = await rec2Agent.post('/api/auth/recruiter/register').send({
      fullName: 'M8 Recruiter Two',
      email: REC_2_EMAIL,
      password: PASSWORD,
    });
    rec2Id = r2.body.data.user.id;

    const rp = await pendingAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M8 Pending Recruiter',
      email: REC_PENDING_EMAIL,
      password: PASSWORD,
    });
    pendingId = rp.body.data.user.id;

    const ro = await otherRecAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M8 Other Recruiter',
      email: REC_OTHER_EMAIL,
      password: PASSWORD,
    });
    otherRecId = ro.body.data.user.id;

    const c1 = await cand1Agent.post('/api/auth/candidate/register').send({
      fullName: 'M8 Candidate One',
      email: CAND_1_EMAIL,
      password: PASSWORD,
    });
    cand1Id = c1.body.data.user.id;

    await cand2Agent.post('/api/auth/candidate/register').send({
      fullName: 'M8 Candidate Two',
      email: CAND_2_EMAIL,
      password: PASSWORD,
    });

    // Companies
    const comp = await rec1Agent.post('/api/companies').send({
      name: `M8 Msg Co ${RUN_ID}`,
      industry: 'Software',
      description: 'Company for M8 messaging & notification tests.',
    });
    companyId = comp.body.data.company.id;
    companySlug = comp.body.data.company.slug;

    // rec2 joins & approved; pending stays pending
    const j2 = await rec2Agent.post(`/api/companies/${companyId}/join`);
    await rec1Agent
      .patch(`/api/companies/${companyId}/members/${j2.body.data.membership.id}`)
      .send({ action: 'approve' });
    await pendingAgent.post(`/api/companies/${companyId}/join`);

    const otherComp = await otherRecAgent.post('/api/companies').send({
      name: `M8 Other Co ${RUN_ID}`,
      industry: 'Fintech',
      description: 'Other company for cross-company isolation tests.',
    });
    otherCompanyId = otherComp.body.data.company.id;

    // Candidate profile + job + application
    await cand1Agent.put('/api/profiles/candidate/me').send({
      fullName: 'M8 Candidate One',
      location: 'Bengaluru',
      summary: 'Full-stack engineer testing application-linked conversations.',
      skills: ['TypeScript', 'PostgreSQL'],
      education: [],
      experience: [],
    });

    const jobRes = await rec1Agent.post('/api/jobs').send({
      title: `M8 Engineer ${RUN_ID}`,
      description: 'Role for testing application-linked conversations.',
      location: 'Remote',
      skillsRequired: ['TypeScript'],
    });
    jobId = jobRes.body.data.job.id;
    await rec1Agent.patch(`/api/jobs/${jobId}/publish`);

    const appRes = await cand1Agent.post('/api/applications').send({ jobId });
    applicationId = appRes.body.data.application.id;
  }, 25000);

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
      await db.delete(users).where(like(users.email, '%@hireflow-m8-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('issues a short-lived socket token distinct from REST access tokens', async () => {
    const unauth = await request(app).post('/api/auth/socket-token');
    expect(unauth.status).toBe(401);

    const res = await cand1Agent.post('/api/auth/socket-token');
    expect(res.status).toBe(200);
    expect(res.body.data.expiresInSeconds).toBe(60);

    const token = res.body.data.token as string;
    const decodedSocket = verifySocketToken(token);
    expect(decodedSocket.sub).toBe(cand1Id);
    expect(decodedSocket.role).toBe('candidate');
    expect(decodedSocket.purpose).toBe('socket');
    expect(typeof decodedSocket.tv).toBe('number');

    // Socket token must not be accepted as a REST access token
    expect(() => verifyAccessToken(token)).toThrow();
  });

  it('includes active recruiter userId in company details without exposing email or phone', async () => {
    const res = await cand1Agent.get(`/api/companies/${companySlug}`);
    expect(res.status).toBe(200);
    const recruiters = res.body.data.activeRecruiters as Array<Record<string, unknown>>;
    expect(recruiters).toHaveLength(2);
    for (const rec of recruiters) {
      expect(typeof rec.userId).toBe('string');
      expect(rec.email).toBeUndefined();
      expect(rec.phone).toBeUndefined();
    }
  });

  it('enforces one conversation per candidate-recruiter pair across all entry points, multiple applications, and concurrent requests', async () => {
    // 1. Concurrent creation from company browsing (general) and application entry point
    const [g1, g2] = await Promise.all([
      cand1Agent.post('/api/conversations').send({
        type: 'candidate_recruiter',
        recipientUserId: rec1Id,
        companyId,
      }),
      cand1Agent.post('/api/conversations').send({
        type: 'candidate_recruiter',
        recipientUserId: rec1Id,
        applicationId,
      }),
    ]);
    expect([g1.status, g2.status].sort((a, b) => a - b)).toEqual([200, 201]);
    const sharedConvId = g1.body.data.conversation.id as string;
    expect(g2.body.data.conversation.id).toBe(sharedConvId);

    // Send a message to verify history is preserved across entry points
    const seedMsg = await cand1Agent
      .post(`/api/conversations/${sharedConvId}/messages`)
      .send({ body: 'Initial message from company browsing' });
    expect(seedMsg.status).toBe(201);

    // 2. Open via candidate application entry point -> same conversation ID, created: false
    const candAppConv = await cand1Agent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: rec1Id,
      applicationId,
    });
    expect(candAppConv.status).toBe(200);
    expect(candAppConv.body.data.created).toBe(false);
    expect(candAppConv.body.data.conversation.id).toBe(sharedConvId);

    // 3. Create a second job + second application by cand1 at the same company
    const job2Res = await rec1Agent.post('/api/jobs').send({
      title: 'Staff Systems Engineer',
      description: 'Build distributed messaging systems with strict correctness.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'full_time',
      experienceMinYears: 3,
      totalVacancies: 1,
      skillsRequired: ['TypeScript', 'PostgreSQL'],
    });
    expect(job2Res.status).toBe(201);
    const job2Id = job2Res.body.data.job.id as string;
    await rec1Agent.patch(`/api/jobs/${job2Id}/publish`);

    const app2Res = await cand1Agent.post('/api/applications').send({ jobId: job2Id });
    expect(app2Res.status).toBe(201);
    const application2Id = app2Res.body.data.application.id as string;

    // Open via recruiter applicant view for second application -> STILL same conversation ID
    const recAppConv = await rec1Agent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: cand1Id,
      applicationId: application2Id,
    });
    expect(recAppConv.status).toBe(200);
    expect(recAppConv.body.data.created).toBe(false);
    expect(recAppConv.body.data.conversation.id).toBe(sharedConvId);
    expect(recAppConv.body.data.conversation.applicationIds).toContain(applicationId);
    expect(recAppConv.body.data.conversation.applicationIds).toContain(application2Id);

    // Existing message history is preserved
    const historyRes = await rec1Agent.get(`/api/conversations/${sharedConvId}/messages`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.messages).toHaveLength(1);
    expect(historyRes.body.data.messages[0].body).toBe('Initial message from company browsing');

    // Recruiter conversation list hides recruiter's own companyName and shows candidate + both jobs
    const recListRes = await rec1Agent.get('/api/conversations');
    expect(recListRes.status).toBe(200);
    const recThread = (
      recListRes.body.data.conversations as Array<{
        id: string;
        companyName: string | null;
        companySlug: string | null;
        otherParticipant: { role: string; location?: string | null };
        applications: Array<{ id: string; jobTitle: string }>;
      }>
    ).find((c) => c.id === sharedConvId);
    expect(recThread).toBeDefined();
    expect(recThread!.companyName).toBeNull();
    expect(recThread!.companySlug).toBeNull();
    expect(recThread!.otherParticipant.role).toBe('candidate');
    expect(recThread!.otherParticipant.location).toBe('Bengaluru');
    expect(recThread!.applications).toHaveLength(2);

    // Candidate conversation list preserves companyName and shows both jobs
    const candListRes = await cand1Agent.get('/api/conversations');
    expect(candListRes.status).toBe(200);
    const candThread = (
      candListRes.body.data.conversations as Array<{
        id: string;
        companyName: string | null;
        applications: Array<{ id: string }>;
      }>
    ).find((c) => c.id === sharedConvId);
    expect(candThread).toBeDefined();
    expect(candThread!.companyName).toBeTruthy();
    expect(candThread!.applications).toHaveLength(2);

    // Other candidate cannot create conversation for cand1's application
    const spoofAppConv = await cand2Agent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: rec1Id,
      applicationId,
    });
    expect(spoofAppConv.status).toBe(403);

    // Candidate cannot initiate general conversation with a pending recruiter
    const pendingConv = await cand1Agent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: pendingId,
      companyId,
    });
    expect(pendingConv.status).toBe(403);
  }, 20000);

  it('supports same-company recruiter_internal conversations and blocks pending/cross-company/candidate access', async () => {
    // Pending recruiter blocked
    const pendingColleagues = await pendingAgent.get('/api/conversations/company-colleagues');
    expect(pendingColleagues.status).toBe(403);

    const pendingInternal = await pendingAgent.post('/api/conversations').send({
      type: 'recruiter_internal',
      recipientUserId: rec1Id,
    });
    expect(pendingInternal.status).toBe(403);

    // Cross-company recruiter blocked
    const crossInternal = await rec1Agent.post('/api/conversations').send({
      type: 'recruiter_internal',
      recipientUserId: otherRecId,
    });
    expect(crossInternal.status).toBe(403);

    // Candidate blocked from recruiter_internal
    const candInternal = await cand1Agent.post('/api/conversations').send({
      type: 'recruiter_internal',
      recipientUserId: rec1Id,
    });
    expect(candInternal.status).toBe(403);

    // Active colleagues list
    const colleaguesRes = await rec1Agent.get('/api/conversations/company-colleagues');
    expect(colleaguesRes.status).toBe(200);
    expect(colleaguesRes.body.data.colleagues).toHaveLength(1);
    expect(colleaguesRes.body.data.colleagues[0].userId).toBe(rec2Id);

    // Create internal conversation & prevent duplicate
    const c1 = await rec1Agent.post('/api/conversations').send({
      type: 'recruiter_internal',
      recipientUserId: rec2Id,
    });
    expect(c1.status).toBe(201);
    expect(c1.body.data.conversation.type).toBe('recruiter_internal');

    const c2 = await rec2Agent.post('/api/conversations').send({
      type: 'recruiter_internal',
      recipientUserId: rec1Id,
    });
    expect(c2.status).toBe(200);
    expect(c2.body.data.conversation.id).toBe(c1.body.data.conversation.id);
  }, 15000);

  it('persists messages, paginates history, tracks unread counts & read status, and enforces notification ownership', async () => {
    const convRes = await cand1Agent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: rec2Id,
      companyId,
    });
    const convId = convRes.body.data.conversation.id as string;

    // Empty & oversized messages rejected
    const emptyMsg = await cand1Agent.post(`/api/conversations/${convId}/messages`).send({
      body: '   ',
    });
    expect(emptyMsg.status).toBe(400);

    const longMsg = await cand1Agent.post(`/api/conversations/${convId}/messages`).send({
      body: 'a'.repeat(4001),
    });
    expect(longMsg.status).toBe(400);

    // Non-participant blocked from reading or sending
    const otherSend = await otherRecAgent.post(`/api/conversations/${convId}/messages`).send({
      body: 'Intruder message',
    });
    expect(otherSend.status).toBe(403);

    const otherRead = await otherRecAgent.get(`/api/conversations/${convId}/messages`);
    expect(otherRead.status).toBe(403);

    // Send 3 messages from cand1 -> rec2
    await cand1Agent.post(`/api/conversations/${convId}/messages`).send({ body: 'Message 1' });
    await cand1Agent.post(`/api/conversations/${convId}/messages`).send({ body: 'Message 2' });
    await cand1Agent.post(`/api/conversations/${convId}/messages`).send({ body: 'Message 3' });

    // Pagination check (limit=2, page=1 returns latest 2 in chronological order)
    const page1 = await rec2Agent.get(`/api/conversations/${convId}/messages?page=1&limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.messages).toHaveLength(2);
    expect(page1.body.data.messages[0].body).toBe('Message 2');
    expect(page1.body.data.messages[1].body).toBe('Message 3');
    expect(page1.body.data.pagination.total).toBe(3);

    // Unread count for rec2 is 3
    const listBeforeRead = await rec2Agent.get('/api/conversations');
    const targetConv = (
      listBeforeRead.body.data.conversations as Array<{ id: string; unreadCount: number }>
    ).find((c) => c.id === convId);
    expect(targetConv?.unreadCount).toBe(3);

    // Mark conversation read -> unreadCount becomes 0
    const markRead = await rec2Agent.patch(`/api/conversations/${convId}/read`);
    expect(markRead.status).toBe(200);
    expect(markRead.body.data.unreadCount).toBe(0);

    const listAfterRead = await rec2Agent.get('/api/conversations');
    const targetConvAfter = (
      listAfterRead.body.data.conversations as Array<{ id: string; unreadCount: number }>
    ).find((c) => c.id === convId);
    expect(targetConvAfter?.unreadCount).toBe(0);

    // Notifications created for rec2 (3 new_message + 2 application_update from cand1's 2 applications)
    const notifRes = await rec2Agent.get('/api/notifications');
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.unreadCount).toBe(5);
    expect(notifRes.body.data.notifications).toHaveLength(5);

    const firstNotifId = notifRes.body.data.notifications[0].id as string;

    // Another user cannot mark rec2's notification as read
    const otherNotifRead = await cand1Agent.patch(`/api/notifications/${firstNotifId}/read`);
    expect(otherNotifRead.status).toBe(403);

    // Mark one notification read -> unreadCount becomes 4
    const markOne = await rec2Agent.patch(`/api/notifications/${firstNotifId}/read`);
    expect(markOne.status).toBe(200);
    expect(markOne.body.data.unreadCount).toBe(4);

    // Mark all remaining notifications read -> unreadCount becomes 0
    const markAll = await rec2Agent.patch('/api/notifications/read-all');
    expect(markAll.status).toBe(200);
    expect(markAll.body.data.unreadCount).toBe(0);

    // Candidate also receives notification when rec2 replies
    await rec2Agent.post(`/api/conversations/${convId}/messages`).send({ body: 'Reply to candidate' });
    const candNotifs = await cand1Agent.get('/api/notifications');
    expect(candNotifs.status).toBe(200);
    const candNotifId = candNotifs.body.data.notifications[0].id as string;

    // Non-owner cannot hard-delete rec2's notification
    const otherDelete = await cand1Agent.delete(`/api/notifications/${firstNotifId}`);
    expect(otherDelete.status).toBe(403);

    // Recruiter hard-deletes one notification -> permanently gone (404 on retry)
    const delOne = await rec2Agent.delete(`/api/notifications/${firstNotifId}`);
    expect(delOne.status).toBe(200);
    expect(delOne.body.data.deletedId).toBe(firstNotifId);

    const delOneRetry = await rec2Agent.delete(`/api/notifications/${firstNotifId}`);
    expect(delOneRetry.status).toBe(404);

    // Recruiter hard-deletes all remaining notifications -> 0 left, candidate's notification intact
    const delAllRec = await rec2Agent.delete('/api/notifications');
    expect(delAllRec.status).toBe(200);
    expect(delAllRec.body.data.deletedCount).toBe(4);

    const recAfterClear = await rec2Agent.get('/api/notifications');
    expect(recAfterClear.body.data.notifications).toHaveLength(0);

    // Candidate hard-deletes their own notification
    const delCandOne = await cand1Agent.delete(`/api/notifications/${candNotifId}`);
    expect(delCandOne.status).toBe(200);
    expect(delCandOne.body.data.deletedId).toBe(candNotifId);
  }, 20000);
});
