import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import {
  applications,
  companies,
  companyMembers,
  conversationApplications,
  conversations,
  jobInvitations,
  jobs,
  messages,
  notifications,
  users,
} from '../src/db/schema.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const REC_EMAIL = `m105-rec-${RUN_ID}@hireflow-m105-test.local`;
const REC_OTHER_EMAIL = `m105-other-${RUN_ID}@hireflow-m105-test.local`;
const CAND_APPLIED_EMAIL = `m105-cand-app-${RUN_ID}@hireflow-m105-test.local`;
const CAND_INVITED_EMAIL = `m105-cand-inv-${RUN_ID}@hireflow-m105-test.local`;
const CAND_STRANGER_EMAIL = `m105-cand-str-${RUN_ID}@hireflow-m105-test.local`;
const PASSWORD = 'StrongPassword123';

describe('M10.5 Job Lifecycle, Safe Deletion & Invitation Consistency', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const recAgent = request.agent(app);
  const otherRecAgent = request.agent(app);
  const appliedCandAgent = request.agent(app);
  const invitedCandAgent = request.agent(app);
  const strangerCandAgent = request.agent(app);

  let companyId = '';
  let otherCompanyId = '';
  let recUserId = '';
  let appliedCandUserId = '';
  let invitedCandUserId = '';
  let strangerCandUserId = '';

  const createdJobIds: string[] = [];
  const createdConversationIds: string[] = [];

  async function createAndPublishJob(title: string) {
    const createRes = await recAgent.post('/api/jobs').send({
      title,
      description: `Detailed engineering role for ${title} with TypeScript and PostgreSQL.`,
      location: 'Bengaluru, India',
      workMode: 'remote',
      employmentType: 'full_time',
      experienceMinYears: 1,
      experienceMaxYears: 5,
      skillsRequired: ['TypeScript', 'PostgreSQL'],
      totalVacancies: 1,
    });
    expect(createRes.status).toBe(201);
    const jobId = createRes.body.data.job.id as string;
    createdJobIds.push(jobId);

    const pubRes = await recAgent.patch(`/api/jobs/${jobId}/publish`);
    expect(pubRes.status).toBe(200);
    return pubRes.body.data.job as {
      id: string;
      status: string;
      publishedAt: string;
      closedAt: string | null;
    };
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    const r1 = await recAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M105 Recruiter',
      email: REC_EMAIL,
      password: PASSWORD,
    });
    recUserId = r1.body.data.user.id;

    await otherRecAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M105 Other Recruiter',
      email: REC_OTHER_EMAIL,
      password: PASSWORD,
    });

    const c1 = await appliedCandAgent.post('/api/auth/candidate/register').send({
      fullName: 'M105 Applied Candidate',
      email: CAND_APPLIED_EMAIL,
      password: PASSWORD,
    });
    appliedCandUserId = c1.body.data.user.id;

    const c2 = await invitedCandAgent.post('/api/auth/candidate/register').send({
      fullName: 'M105 Invited Candidate',
      email: CAND_INVITED_EMAIL,
      password: PASSWORD,
    });
    invitedCandUserId = c2.body.data.user.id;

    const c3 = await strangerCandAgent.post('/api/auth/candidate/register').send({
      fullName: 'M105 Stranger Candidate',
      email: CAND_STRANGER_EMAIL,
      password: PASSWORD,
    });
    strangerCandUserId = c3.body.data.user.id;

    await recAgent.put('/api/profiles/recruiter/me').send({
      fullName: 'M105 Recruiter',
      designation: 'Hiring Manager',
    });

    for (const agent of [appliedCandAgent, invitedCandAgent, strangerCandAgent]) {
      const name =
        agent === appliedCandAgent
          ? 'M105 Applied Candidate'
          : agent === invitedCandAgent
            ? 'M105 Invited Candidate'
            : 'M105 Stranger Candidate';
      await agent.put('/api/profiles/candidate/me').send({
        fullName: name,
        location: 'Bengaluru, India',
        summary: 'Backend software engineer working with Node.js, TypeScript, and PostgreSQL.',
        skills: ['TypeScript', 'PostgreSQL', 'Node.js'],
        education: [],
        experience: [],
      });
      await agent.patch('/api/profiles/candidate/me/availability').send({
        availability: 'actively_looking',
        isDiscoverable: true,
        allowInvitations: true,
      });
    }

    const comp = await recAgent.post('/api/companies').send({
      name: `M105 Primary Co ${RUN_ID}`,
      industry: 'Software',
      description: 'Primary test company for M10.5 lifecycle verification.',
    });
    companyId = comp.body.data.company.id;

    const otherComp = await otherRecAgent.post('/api/companies').send({
      name: `M105 Other Co ${RUN_ID}`,
      industry: 'Fintech',
      description: 'Secondary test company for authorization checks.',
    });
    otherCompanyId = otherComp.body.data.company.id;
  }, 30000);

  afterAll(async () => {
    const db = getDb();
    const userIds = [recUserId, appliedCandUserId, invitedCandUserId, strangerCandUserId].filter(
      Boolean,
    );

    if (createdConversationIds.length > 0) {
      await db.delete(conversations).where(inArray(conversations.id, createdConversationIds));
    }
    if (userIds.length > 0) {
      await db.delete(notifications).where(inArray(notifications.userId, userIds));
      await db.delete(applications).where(inArray(applications.candidateUserId, userIds));
    }
    if (createdJobIds.length > 0) {
      await db.delete(jobs).where(inArray(jobs.id, createdJobIds));
    }
    const compIds = [companyId, otherCompanyId].filter(Boolean);
    if (compIds.length > 0) {
      await db.delete(companyMembers).where(inArray(companyMembers.companyId, compIds));
      await db.delete(companies).where(inArray(companies.id, compIds));
    }
    await db
      .delete(users)
      .where(
        inArray(users.email, [
          REC_EMAIL,
          REC_OTHER_EMAIL,
          CAND_APPLIED_EMAIL,
          CAND_INVITED_EMAIL,
          CAND_STRANGER_EMAIL,
        ]),
      );

    process.env.JWT_SECRET = originalJwtSecret;
    await closeDatabase();
  }, 30000);

  it('blocks deletion with applications using accurate non-archive message and allows closing while preserving apps, history, messages, and notifications', async () => {
    const job = await createAndPublishJob(`M105 Applied Role ${RUN_ID}`);
    const db = getDb();

    const applyRes = await appliedCandAgent.post('/api/applications').send({
      jobId: job.id,
      coverNote: 'Interested in this role.',
    });
    expect(applyRes.status).toBe(201);
    const appId = applyRes.body.data.application.id as string;

    // Create a conversation linked to the application with a message
    const convRes = await appliedCandAgent.post('/api/conversations').send({
      type: 'candidate_recruiter',
      recipientUserId: recUserId,
      applicationId: appId,
    });
    expect([200, 201]).toContain(convRes.status);
    const convId = convRes.body.data.conversation.id as string;
    createdConversationIds.push(convId);

    const msgRes = await appliedCandAgent.post(`/api/conversations/${convId}/messages`).send({
      body: 'Hello, checking on my application.',
    });
    expect(msgRes.status).toBe(201);

    // Attempt permanent delete -> 409 JOB_HAS_APPLICATIONS with no "archive" mention
    const delRes = await recAgent.delete(`/api/jobs/${job.id}`);
    expect(delRes.status).toBe(409);
    expect(delRes.body.error.code).toBe('JOB_HAS_APPLICATIONS');
    expect(delRes.body.error.message.toLowerCase()).not.toContain('archive');
    expect(delRes.body.error.message.toLowerCase()).toContain('close');

    // Close job
    const closeRes = await recAgent.patch(`/api/jobs/${job.id}/close`);
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.job.status).toBe('closed');
    expect(closeRes.body.data.job.closedAt).toBeTruthy();

    // Closed job does not appear in keyword or semantic candidate search
    const kwRes = await strangerCandAgent.get(`/api/jobs?mode=keyword&q=${encodeURIComponent(job.id)}`);
    expect(kwRes.status).toBe(200);
    expect(kwRes.body.data.jobs.some((j: { id: string }) => j.id === job.id)).toBe(false);

    const semRes = await strangerCandAgent.get(`/api/jobs?mode=semantic&q=M105+Applied+Role+${RUN_ID}`);
    expect(semRes.status).toBe(200);
    expect(semRes.body.data.jobs.some((j: { id: string }) => j.id === job.id)).toBe(false);

    // New applications & invitations blocked on closed job
    const strangerApply = await strangerCandAgent.post('/api/applications').send({ jobId: job.id });
    expect(strangerApply.status).toBe(409);
    expect(strangerApply.body.error.code).toBe('JOB_NOT_OPEN');

    const closedInv = await recAgent.post('/api/invitations').send({
      jobId: job.id,
      candidateUserId: invitedCandUserId,
    });
    expect(closedInv.status).toBe(409);
    expect(closedInv.body.error.code).toBe('JOB_NOT_OPEN');

    // Applied candidate can view closed job details; stranger and other recruiter get 404
    const appliedDetail = await appliedCandAgent.get(`/api/jobs/${job.id}`);
    expect(appliedDetail.status).toBe(200);
    expect(appliedDetail.body.data.job.status).toBe('closed');
    expect(appliedDetail.body.data.hasApplied).toBe(true);

    const strangerDetail = await strangerCandAgent.get(`/api/jobs/${job.id}`);
    expect(strangerDetail.status).toBe(404);

    const otherRecDetail = await otherRecAgent.get(`/api/jobs/${job.id}`);
    expect(otherRecDetail.status).toBe(404);

    // Recruiter can still manage existing application after closure
    const statusRes = await recAgent.patch(`/api/applications/${appId}/status`).send({
      status: 'shortlisted',
      expectedVersion: 1,
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.application.status).toBe('shortlisted');

    // History, conversation link, and message remain intact
    const historyRes = await appliedCandAgent.get(`/api/applications/${appId}/history`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.history.length).toBeGreaterThanOrEqual(2);

    const convLinks = await db
      .select()
      .from(conversationApplications)
      .where(eq(conversationApplications.applicationId, appId));
    expect(convLinks).toHaveLength(1);

    const convMsgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, convId));
    expect(convMsgs).toHaveLength(1);
  }, 25000);

  it('deletes zero-application jobs cleanly and removes ONLY that job invitation notifications', async () => {
    const db = getDb();
    const job = await createAndPublishJob(`M105 Zero App Delete ${RUN_ID}`);

    // Invite candidate -> creates a job_invitation notification
    const invRes = await recAgent.post('/api/invitations').send({
      jobId: job.id,
      candidateUserId: invitedCandUserId,
      message: 'Please take a look.',
    });
    expect(invRes.status).toBe(201);
    const invId = invRes.body.data.invitation.id as string;

    // Create an unrelated system notification for the same candidate
    const [unrelatedNotif] = await db
      .insert(notifications)
      .values({
        userId: invitedCandUserId,
        type: 'system',
        title: 'Unrelated System Notice',
        body: 'Should remain after job deletion.',
      })
      .returning();

    const invNotifsBefore = await db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.type, 'job_invitation'), eq(notifications.referenceId, invId)),
      );
    expect(invNotifsBefore).toHaveLength(1);

    // Permanently delete zero-app job
    const delRes = await recAgent.delete(`/api/jobs/${job.id}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.deletedJobId).toBe(job.id);

    // Invitation notification is removed; unrelated notification remains intact
    const invNotifsAfter = await db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.type, 'job_invitation'), eq(notifications.referenceId, invId)),
      );
    expect(invNotifsAfter).toHaveLength(0);

    const unrelatedAfter = await db
      .select()
      .from(notifications)
      .where(eq(notifications.id, unrelatedNotif.id));
    expect(unrelatedAfter).toHaveLength(1);
  });

  it('preserves pending invitations on close, blocks accept with 409 JOB_NOT_OPEN, allows decline, exposes jobStatus, and restores accept on reopen while keeping expired ones expired', async () => {
    const db = getDb();
    const job = await createAndPublishJob(`M105 Invite Lifecycle ${RUN_ID}`);
    const originalPublishedAt = job.publishedAt;

    // Active pending invitation for invitedCand
    const invRes = await recAgent.post('/api/invitations').send({
      jobId: job.id,
      candidateUserId: invitedCandUserId,
    });
    expect(invRes.status).toBe(201);
    const pendingInvId = invRes.body.data.invitation.id as string;

    // Second invitation for strangerCand that we will manually mark past-expiry
    const expInvRes = await recAgent.post('/api/invitations').send({
      jobId: job.id,
      candidateUserId: strangerCandUserId,
    });
    expect(expInvRes.status).toBe(201);
    const expiredInvId = expInvRes.body.data.invitation.id as string;
    await db
      .update(jobInvitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(jobInvitations.id, expiredInvId));

    // Close the job
    const closeRes = await recAgent.patch(`/api/jobs/${job.id}/close`);
    expect(closeRes.status).toBe(200);

    // Candidate invitation API exposes job.status === 'closed' and preserves pending status
    const listClosed = await invitedCandAgent.get('/api/invitations/me');
    expect(listClosed.status).toBe(200);
    const closedInv = listClosed.body.data.invitations.find(
      (i: { id: string }) => i.id === pendingInvId,
    );
    expect(closedInv).toBeTruthy();
    expect(closedInv.status).toBe('pending');
    expect(closedInv.job.status).toBe('closed');

    // Notification API exposes jobStatus === 'closed' for the invitation notification
    const notifRes = await invitedCandAgent.get('/api/notifications');
    expect(notifRes.status).toBe(200);
    const invNotif = notifRes.body.data.notifications.find(
      (n: { referenceId: string | null }) => n.referenceId === pendingInvId,
    );
    expect(invNotif).toBeTruthy();
    expect(invNotif.jobStatus).toBe('closed');

    // Accepting while closed returns 409 JOB_NOT_OPEN and leaves invitation pending
    const acceptClosed = await invitedCandAgent
      .patch(`/api/invitations/${pendingInvId}/respond`)
      .send({ action: 'accept' });
    expect(acceptClosed.status).toBe(409);
    expect(acceptClosed.body.error.code).toBe('JOB_NOT_OPEN');

    const [stillPending] = await db
      .select()
      .from(jobInvitations)
      .where(eq(jobInvitations.id, pendingInvId));
    expect(stillPending.status).toBe('pending');
    expect(stillPending.respondedAt).toBeNull();

    // Reopen job -> preserves original publishedAt, clears closedAt
    const reopenRes = await recAgent.patch(`/api/jobs/${job.id}/publish`);
    expect(reopenRes.status).toBe(200);
    expect(reopenRes.body.data.job.status).toBe('open');
    expect(reopenRes.body.data.job.closedAt).toBeNull();
    expect(new Date(reopenRes.body.data.job.publishedAt).getTime()).toBe(
      new Date(originalPublishedAt).getTime(),
    );

    // Expired invitation stays expired after reopening
    const expList = await strangerCandAgent.get('/api/invitations/me');
    const expInv = expList.body.data.invitations.find(
      (i: { id: string }) => i.id === expiredInvId,
    );
    expect(expInv.status).toBe('expired');

    // Unexpired pending invitation is now actionable again
    const acceptReopened = await invitedCandAgent
      .patch(`/api/invitations/${pendingInvId}/respond`)
      .send({ action: 'accept' });
    expect(acceptReopened.status).toBe(200);
    expect(acceptReopened.body.data.invitation.status).toBe('accepted');

    // Declining a pending invitation on a closed job still works
    const declineJob = await createAndPublishJob(`M105 Decline Closed ${RUN_ID}`);
    const decInvRes = await recAgent.post('/api/invitations').send({
      jobId: declineJob.id,
      candidateUserId: appliedCandUserId,
    });
    expect(decInvRes.status).toBe(201);
    const decInvId = decInvRes.body.data.invitation.id as string;

    await recAgent.patch(`/api/jobs/${declineJob.id}/close`);
    const declineRes = await appliedCandAgent
      .patch(`/api/invitations/${decInvId}/respond`)
      .send({ action: 'decline' });
    expect(declineRes.status).toBe(200);
    expect(declineRes.body.data.invitation.status).toBe('declined');
  }, 25000);

  it('serializes concurrent invitation creation vs job closure and vs permanent deletion', async () => {
    const closeRaceJob = await createAndPublishJob(`M105 Race Close ${RUN_ID}`);
    const [invRace, closeRace] = await Promise.all([
      recAgent.post('/api/invitations').send({
        jobId: closeRaceJob.id,
        candidateUserId: invitedCandUserId,
      }),
      recAgent.patch(`/api/jobs/${closeRaceJob.id}/close`),
    ]);
    expect(closeRace.status).toBe(200);
    expect([201, 409]).toContain(invRace.status);
    if (invRace.status === 409) {
      expect(invRace.body.error.code).toBe('JOB_NOT_OPEN');
    }

    const delRaceJob = await createAndPublishJob(`M105 Race Delete ${RUN_ID}`);
    const [invDelRace, delRace] = await Promise.all([
      recAgent.post('/api/invitations').send({
        jobId: delRaceJob.id,
        candidateUserId: strangerCandUserId,
      }),
      recAgent.delete(`/api/jobs/${delRaceJob.id}`),
    ]);
    expect(delRace.status).toBe(200);
    expect([201, 404]).toContain(invDelRace.status);

    // No orphaned invitation notification remains after delete wins or commits first
    const db = getDb();
    const remainingInvs = await db
      .select()
      .from(jobInvitations)
      .where(eq(jobInvitations.jobId, delRaceJob.id));
    expect(remainingInvs).toHaveLength(0);
  });
});
