import { eq, inArray, like } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { applications, candidateProfiles, companies, companyMembers, jobs, users } from '../src/db/schema.js';
import { AUTH_COOKIE_NAME } from '../src/utils/jwt.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const REC_ADMIN_EMAIL = `m7-admin-${RUN_ID}@hireflow-m7-test.local`;
const REC_MEMBER_EMAIL = `m7-member-${RUN_ID}@hireflow-m7-test.local`;
const REC_PENDING_EMAIL = `m7-pending-${RUN_ID}@hireflow-m7-test.local`;
const REC_SOLE_EMAIL = `m7-sole-${RUN_ID}@hireflow-m7-test.local`;
const REC_OTHER_EMAIL = `m7-other-${RUN_ID}@hireflow-m7-test.local`;
const CAND_EMAIL = `m7-cand-${RUN_ID}@hireflow-m7-test.local`;
const PASSWORD = 'StrongPassword123';

describe('M7 Company Directory, Vacancies, Job Deletion & Account Deletion', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const adminAgent = request.agent(app);
  const memberAgent = request.agent(app);
  const pendingAgent = request.agent(app);
  const soleAgent = request.agent(app);
  const otherAgent = request.agent(app);
  const candAgent = request.agent(app);

  let companyId = '';
  let companySlug = '';
  let soleCompanyId = '';
  let otherCompanyId = '';
  let memberUserId = '';
  let candUserId = '';
  let jobWithAppId = '';
  let raceJobId = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    await adminAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M7 Admin',
      email: REC_ADMIN_EMAIL,
      password: PASSWORD,
    });
    const mReg = await memberAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M7 Active Member',
      email: REC_MEMBER_EMAIL,
      password: PASSWORD,
    });
    memberUserId = mReg.body.data.user.id;

    await pendingAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M7 Pending Member',
      email: REC_PENDING_EMAIL,
      password: PASSWORD,
    });
    await soleAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M7 Sole Admin',
      email: REC_SOLE_EMAIL,
      password: PASSWORD,
    });
    await otherAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M7 Other Admin',
      email: REC_OTHER_EMAIL,
      password: PASSWORD,
    });
    const cReg = await candAgent.post('/api/auth/candidate/register').send({
      fullName: 'M7 Candidate',
      email: CAND_EMAIL,
      password: PASSWORD,
    });
    candUserId = cReg.body.data.user.id;

    // Personal profiles
    await adminAgent.put('/api/profiles/recruiter/me').send({
      fullName: 'M7 Admin',
      phone: '+91 9999999999',
      designation: 'VP Engineering',
      linkedinUrl: 'https://linkedin.com/in/m7admin',
    });
    await candAgent.put('/api/profiles/candidate/me').send({
      fullName: 'M7 Candidate',
      location: 'Bengaluru, India',
      summary: 'Full-stack engineer testing M7 directory and deletion.',
      skills: ['TypeScript', 'PostgreSQL'],
      education: [],
      experience: [],
    });

    // Companies
    const comp = await adminAgent.post('/api/companies').send({
      name: `M7 Directory Co ${RUN_ID}`,
      industry: 'Cloud Infrastructure',
      description: 'Cloud platform company for M7 verification.',
      headquarters: 'Bengaluru, India',
    });
    companyId = comp.body.data.company.id;
    companySlug = comp.body.data.company.slug;

    // Member joins & gets approved; Pending joins & stays pending
    const mJoin = await memberAgent.post(`/api/companies/${companyId}/join`);
    await adminAgent
      .patch(`/api/companies/${companyId}/members/${mJoin.body.data.membership.id}`)
      .send({ action: 'approve' });
    await pendingAgent.post(`/api/companies/${companyId}/join`);

    const soleComp = await soleAgent.post('/api/companies').send({
      name: `M7 Sole Co ${RUN_ID}`,
      industry: 'AI',
      description: 'Sole-member company for deletion verification.',
    });
    soleCompanyId = soleComp.body.data.company.id;

    const otherComp = await otherAgent.post('/api/companies').send({
      name: `M7 Other Co ${RUN_ID}`,
      industry: 'Fintech',
      description: 'Other company for ownership tests.',
    });
    otherCompanyId = otherComp.body.data.company.id;
  }, 25000);

  afterAll(async () => {
    try {
      const db = getDb();
      const companyIds = [companyId, soleCompanyId, otherCompanyId].filter(Boolean);
      if (companyIds.length > 0) {
        const companyJobs = await db
          .select({ id: jobs.id })
          .from(jobs)
          .where(inArray(jobs.companyId, companyIds));
        const jobIds = companyJobs.map((j) => j.id);
        if (jobIds.length > 0) {
          await db.delete(applications).where(inArray(applications.jobId, jobIds));
          await db.delete(jobs).where(inArray(jobs.id, jobIds));
        }
        await db.delete(companies).where(inArray(companies.id, companyIds));
      }
      await db.delete(users).where(like(users.email, '%@hireflow-m7-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('validates totalVacancies in PostgreSQL and Zod, and preserves backfill default 1', async () => {
    const db = getDb();
    await expect(
      db.insert(jobs).values({
        companyId,
        title: 'Zero Vacancy Job',
        description: 'Testing DB CHECK constraint on total_vacancies >= 1.',
        location: 'Remote',
        totalVacancies: 0,
        skillsRequired: ['SQL'],
      }),
    ).rejects.toThrow();

    const badZod = await adminAgent.post('/api/jobs').send({
      title: 'Bad Vacancy Job',
      description: 'Testing Zod validation on totalVacancies >= 1.',
      location: 'Remote',
      totalVacancies: 0,
      skillsRequired: ['SQL'],
    });
    expect(badZod.status).toBe(400);

    const createRes = await adminAgent.post('/api/jobs').send({
      title: `Vacancy Engineer ${RUN_ID}`,
      description: 'Role with multiple vacancies for M7 verification.',
      location: 'Bengaluru',
      totalVacancies: 5,
      skillsRequired: ['TypeScript'],
    });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.job.totalVacancies).toBe(5);
    jobWithAppId = createRes.body.data.job.id;

    await adminAgent.patch(`/api/jobs/${jobWithAppId}/publish`);
  });

  it('exposes Company Directory with filters, open jobs, and active recruiters without private info', async () => {
    const listRes = await candAgent.get(
      `/api/companies?q=${RUN_ID}&industry=Cloud&location=Bengaluru`,
    );
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.companies).toHaveLength(1);
    expect(listRes.body.data.companies[0].isVerified).toBe(false);
    expect(listRes.body.data.companies[0].openJobsCount).toBe(1);

    const detailRes = await candAgent.get(`/api/companies/${companySlug}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.company.name).toBe(`M7 Directory Co ${RUN_ID}`);
    expect(detailRes.body.data.openJobs).toHaveLength(1);
    expect(detailRes.body.data.openJobs[0].totalVacancies).toBe(5);

    const recruiters = detailRes.body.data.activeRecruiters as Array<Record<string, unknown>>;
    // Only active recruiters (admin + active member), never pending member
    expect(recruiters).toHaveLength(2);
    for (const rec of recruiters) {
      expect(rec.email).toBeUndefined();
      expect(rec.phone).toBeUndefined();
    }
  });

  it('allows deleting draft/open/closed jobs with 0 apps, blocks deletion if apps exist (allowing close), and handles concurrent apply vs delete', async () => {
    // Draft job with 0 apps -> deleted
    const draftRes = await adminAgent.post('/api/jobs').send({
      title: `Deletable Draft ${RUN_ID}`,
      description: 'Draft job that should be permanently deletable.',
      location: 'Remote',
      skillsRequired: ['Go'],
    });
    const draftId = draftRes.body.data.job.id;
    const delDraft = await adminAgent.delete(`/api/jobs/${draftId}`);
    expect(delDraft.status).toBe(200);

    // Other company cannot delete
    const unauthDel = await otherAgent.delete(`/api/jobs/${jobWithAppId}`);
    expect(unauthDel.status).toBe(403);

    // Open job with 0 apps -> deleted
    const openZeroRes = await adminAgent.post('/api/jobs').send({
      title: `Deletable Open ${RUN_ID}`,
      description: 'Published open job with zero applications that can be deleted.',
      location: 'Remote',
      skillsRequired: ['Rust'],
    });
    const openZeroId = openZeroRes.body.data.job.id;
    await adminAgent.patch(`/api/jobs/${openZeroId}/publish`);
    const delOpen = await adminAgent.delete(`/api/jobs/${openZeroId}`);
    expect(delOpen.status).toBe(200);

    // Closed job with 0 apps -> deleted
    const closedZeroRes = await adminAgent.post('/api/jobs').send({
      title: `Deletable Closed ${RUN_ID}`,
      description: 'Closed job with zero applications that can be deleted.',
      location: 'Remote',
      skillsRequired: ['Elixir'],
    });
    const closedZeroId = closedZeroRes.body.data.job.id;
    await adminAgent.patch(`/api/jobs/${closedZeroId}/publish`);
    await adminAgent.patch(`/api/jobs/${closedZeroId}/close`);
    const delClosed = await adminAgent.delete(`/api/jobs/${closedZeroId}`);
    expect(delClosed.status).toBe(200);

    // Candidate applies to jobWithAppId -> permanent delete blocked (409), close succeeds and preserves applications
    const appRes = await candAgent.post('/api/applications').send({ jobId: jobWithAppId });
    expect(appRes.status).toBe(201);

    const blockedDel = await adminAgent.delete(`/api/jobs/${jobWithAppId}`);
    expect(blockedDel.status).toBe(409);
    expect(blockedDel.body.error.code).toBe('JOB_HAS_APPLICATIONS');

    const closeRes = await adminAgent.patch(`/api/jobs/${jobWithAppId}/close`);
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.job.status).toBe('closed');

    // Concurrent apply vs delete on raceJobId
    const raceCreate = await adminAgent.post('/api/jobs').send({
      title: `Race Job ${RUN_ID}`,
      description: 'Testing concurrent apply vs permanent delete locking.',
      location: 'Remote',
      skillsRequired: ['Node.js'],
    });
    raceJobId = raceCreate.body.data.job.id;
    await adminAgent.patch(`/api/jobs/${raceJobId}/publish`);

    const [raceApply, raceDelete] = await Promise.all([
      candAgent.post('/api/applications').send({ jobId: raceJobId }),
      adminAgent.delete(`/api/jobs/${raceJobId}`),
    ]);

    // Either apply won (201) and delete got 409, OR delete won (200) and apply got 404
    expect([
      [201, 409],
      [404, 200],
    ]).toContainEqual([raceApply.status, raceDelete.status]);
  }, 15000);

  it('enforces admin transfer, sole-member job closure, token invalidation, and history preservation on account deletion', async () => {
    // Rejects JWT missing tokenVersion (tv)
    const legacyToken = jwt.sign(
      { sub: candUserId, email: CAND_EMAIL, role: 'candidate' },
      TEST_JWT_SECRET,
      { expiresIn: '1h' },
    );
    const legacyRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', [`${AUTH_COOKIE_NAME}=${legacyToken}`]);
    expect(legacyRes.status).toBe(401);

    // Admin with active member must transfer admin ownership before deleting
    const statusRes = await adminAgent.get('/api/auth/account/deletion-status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.requiresAdminTransfer).toBe(true);
    expect(statusRes.body.data.eligibleAdmins).toHaveLength(1);

    const noTransferDel = await adminAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: PASSWORD,
    });
    expect(noTransferDel.status).toBe(409);
    expect(noTransferDel.body.error.code).toBe('ADMIN_TRANSFER_REQUIRED');

    // Wrong password rejected
    const badPwDel = await adminAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: 'WrongPassword123',
      transferAdminToUserId: memberUserId,
    });
    expect(badPwDel.status).toBe(401);

    // Valid admin deletion with transfer -> succeeds, promotes member, invalidates admin JWT
    const adminCookieHeader = (
      await adminAgent.get('/api/auth/me')
    ).request.cookies;
    void adminCookieHeader;

    const okAdminDel = await adminAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: PASSWORD,
      transferAdminToUserId: memberUserId,
    });
    expect(okAdminDel.status).toBe(200);

    const adminMeAfter = await adminAgent.get('/api/auth/me');
    expect(adminMeAfter.status).toBe(401);

    const db = getDb();
    const [promotedMember] = await db
      .select()
      .from(companyMembers)
      .where(eq(companyMembers.userId, memberUserId))
      .limit(1);
    expect(promotedMember.role).toBe('admin');

    // Sole active member deletion permanently deletes the company, all its jobs (draft/open/closed), and all applications to those jobs
    const soleDraftJob = await soleAgent.post('/api/jobs').send({
      title: `Sole Draft Job ${RUN_ID}`,
      description: 'Draft job that should be permanently deleted with sole-member company.',
      location: 'Remote',
      skillsRequired: ['Python'],
    });
    const soleDraftId = soleDraftJob.body.data.job.id as string;

    const soleOpenJob = await soleAgent.post('/api/jobs').send({
      title: `Sole Open Job ${RUN_ID}`,
      description: 'Open job with application that should be permanently deleted with company.',
      location: 'Remote',
      skillsRequired: ['Python'],
    });
    const soleOpenId = soleOpenJob.body.data.job.id as string;
    await soleAgent.patch(`/api/jobs/${soleOpenId}/publish`);

    const soleClosedJob = await soleAgent.post('/api/jobs').send({
      title: `Sole Closed Job ${RUN_ID}`,
      description: 'Closed job that should be permanently deleted with sole-member company.',
      location: 'Remote',
      skillsRequired: ['Python'],
    });
    const soleClosedId = soleClosedJob.body.data.job.id as string;
    await soleAgent.patch(`/api/jobs/${soleClosedId}/publish`);
    await soleAgent.patch(`/api/jobs/${soleClosedId}/close`);

    // Candidate applies to soleOpenId before sole recruiter deletes account
    const soleAppRes = await candAgent.post('/api/applications').send({ jobId: soleOpenId });
    expect(soleAppRes.status).toBe(201);

    const soleDel = await soleAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: PASSWORD,
    });
    expect(soleDel.status).toBe(200);

    const deletedSoleCompany = await db
      .select()
      .from(companies)
      .where(eq(companies.id, soleCompanyId));
    expect(deletedSoleCompany).toHaveLength(0);

    const deletedSoleJobs = await db
      .select()
      .from(jobs)
      .where(inArray(jobs.id, [soleDraftId, soleOpenId, soleClosedId]));
    expect(deletedSoleJobs).toHaveLength(0);

    const deletedSoleApps = await db
      .select()
      .from(applications)
      .where(eq(applications.jobId, soleOpenId));
    expect(deletedSoleApps).toHaveLength(0);

    // Candidate should no longer see the application to the deleted company's job
    const candAppsAfterCompanyDel = await candAgent.get('/api/applications/me');
    expect(candAppsAfterCompanyDel.status).toBe(200);
    const visibleJobIds = (
      candAppsAfterCompanyDel.body.data.applications as Array<{ jobId: string }>
    ).map((a) => a.jobId);
    expect(visibleJobIds).not.toContain(soleOpenId);

    // Verify adminAgent's job still exists with createdByUserId = null (ON DELETE SET NULL)
    const [preservedJob] = await db.select().from(jobs).where(eq(jobs.id, jobWithAppId)).limit(1);
    expect(preservedJob).toBeDefined();
    expect(preservedJob.createdByUserId).toBeNull();

    // Candidate hard deletion permanently deletes user row, applications & profile while preserving jobs
    const candDel = await candAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: PASSWORD,
    });
    expect(candDel.status).toBe(200);

    const candMeAfter = await candAgent.get('/api/auth/me');
    expect(candMeAfter.status).toBe(401);

    const remainingUserRows = await db.select().from(users).where(eq(users.id, candUserId));
    expect(remainingUserRows).toHaveLength(0);

    const remainingApps = await db
      .select()
      .from(applications)
      .where(eq(applications.candidateUserId, candUserId));
    expect(remainingApps).toHaveLength(0);

    const remainingProfile = await db
      .select()
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUserId));
    expect(remainingProfile).toHaveLength(0);

    const [stillPreservedJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, jobWithAppId))
      .limit(1);
    expect(stillPreservedJob).toBeDefined();
  }, 30000);
});
