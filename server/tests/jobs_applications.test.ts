import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { applications, companies, jobs, users } from '../src/db/schema.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const REC_A_EMAIL = `reca-${RUN_ID}@hireflow-m6-test.local`;
const REC_PENDING_EMAIL = `recp-${RUN_ID}@hireflow-m6-test.local`;
const REC_B_EMAIL = `recb-${RUN_ID}@hireflow-m6-test.local`;
const CAND_1_EMAIL = `cand1-${RUN_ID}@hireflow-m6-test.local`;
const CAND_2_EMAIL = `cand2-${RUN_ID}@hireflow-m6-test.local`;
const PASSWORD = 'StrongPassword123';

describe('M6 Jobs, Search & Applications', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const recAAgent = request.agent(app);
  const recPendingAgent = request.agent(app);
  const recBAgent = request.agent(app);
  const cand1Agent = request.agent(app);
  const cand2Agent = request.agent(app);

  let companyAId = '';
  let companyBId = '';
  let draftJobId = '';
  let openJobId = '';
  let closedJobId = '';
  let raceJobId = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    await recAAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Recruiter Alpha',
      email: REC_A_EMAIL,
      password: PASSWORD,
    });
    await recPendingAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Recruiter Pending',
      email: REC_PENDING_EMAIL,
      password: PASSWORD,
    });
    await recBAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Recruiter Beta',
      email: REC_B_EMAIL,
      password: PASSWORD,
    });
    await cand1Agent.post('/api/auth/candidate/register').send({
      fullName: 'Candidate One',
      email: CAND_1_EMAIL,
      password: PASSWORD,
    });
    await cand2Agent.post('/api/auth/candidate/register').send({
      fullName: 'Candidate Two',
      email: CAND_2_EMAIL,
      password: PASSWORD,
    });

    const compA = await recAAgent.post('/api/companies').send({
      name: `M6 Alpha ${RUN_ID}`,
      industry: 'Software',
      description: 'Alpha test company for M6 jobs and applications.',
    });
    companyAId = compA.body.data.company.id;

    // recPendingAgent requests to join Company A (stays pending)
    await recPendingAgent.post(`/api/companies/${companyAId}/join`);

    const compB = await recBAgent.post('/api/companies').send({
      name: `M6 Beta ${RUN_ID}`,
      industry: 'Fintech',
      description: 'Beta test company for M6 cross-company isolation.',
    });
    companyBId = compB.body.data.company.id;

    // Complete profile for cand1Agent (cand2Agent intentionally left without profile first)
    await cand1Agent.put('/api/profiles/candidate/me').send({
      fullName: 'Candidate One',
      location: 'Bengaluru, India',
      summary: 'Experienced TypeScript and PostgreSQL backend developer.',
      skills: ['TypeScript', 'PostgreSQL', 'Node.js'],
      education: [],
      experience: [],
      resumeUrl: 'https://example.com/cand1-resume.pdf',
    });
  }, 20000);

  afterAll(async () => {
    try {
      const db = getDb();
      const testCompanies = [companyAId, companyBId].filter(Boolean);
      if (testCompanies.length > 0) {
        const testJobs = await db
          .select({ id: jobs.id })
          .from(jobs)
          .where(inArray(jobs.companyId, testCompanies));
        const jobIds = testJobs.map((j) => j.id);
        if (jobIds.length > 0) {
          await db.delete(applications).where(inArray(applications.jobId, jobIds));
          await db.delete(jobs).where(inArray(jobs.id, jobIds));
        }
        await db.delete(companies).where(inArray(companies.id, testCompanies));
      }
      await db.delete(users).where(like(users.email, '%@hireflow-m6-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('requires authentication for job browsing/searching', async () => {
    const res = await request(app).get('/api/jobs');
    expect(res.status).toBe(401);
  });

  it('enforces PostgreSQL CHECK constraints on salary and experience ranges', async () => {
    const db = getDb();
    await expect(
      db.insert(jobs).values({
        companyId: companyAId,
        title: 'Invalid Salary Job',
        description: 'Testing DB-level check constraint for salary bounds.',
        location: 'Remote',
        salaryMin: 200000,
        salaryMax: 100000,
        skillsRequired: ['SQL'],
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(jobs).values({
        companyId: companyAId,
        title: 'Invalid Exp Job',
        description: 'Testing DB-level check constraint for experience bounds.',
        location: 'Remote',
        experienceMinYears: 5,
        experienceMaxYears: 2,
        skillsRequired: ['SQL'],
      }),
    ).rejects.toThrow();
  });

  it('creates draft jobs, blocks pending/other-company recruiters, and enforces draft -> open -> closed lifecycle', async () => {
    // Pending recruiter blocked
    const pendingCreate = await recPendingAgent.post('/api/jobs').send({
      title: 'Blocked Job',
      description: 'Pending members should not be able to create jobs.',
      location: 'Remote',
      skillsRequired: ['TypeScript'],
    });
    expect(pendingCreate.status).toBe(403);

    // Candidate blocked
    const candCreate = await cand1Agent.post('/api/jobs').send({
      title: 'Candidate Job',
      description: 'Candidates cannot create jobs on the platform.',
      location: 'Remote',
      skillsRequired: ['TypeScript'],
    });
    expect(candCreate.status).toBe(403);

    // Create draft job (client tries to spoof status: 'open' and companyId: companyBId)
    const createDraft = await recAAgent.post('/api/jobs').send({
      title: `Backend Engineer ${RUN_ID}`,
      description: 'Build resilient APIs and PostgreSQL data pipelines for HireFlow.',
      location: 'Bengaluru, India',
      workMode: 'hybrid',
      employmentType: 'full_time',
      experienceMinYears: 2,
      experienceMaxYears: 5,
      salaryMin: 1800000,
      salaryMax: 2800000,
      skillsRequired: ['TypeScript', 'PostgreSQL'],
      status: 'open',
      companyId: companyBId,
    });
    expect(createDraft.status).toBe(201);
    expect(createDraft.body.data.job.status).toBe('draft');
    expect(createDraft.body.data.job.companyId).toBe(companyAId);
    draftJobId = createDraft.body.data.job.id;

    // Cannot close a draft job directly
    const closeDraft = await recAAgent.patch(`/api/jobs/${draftJobId}/close`);
    expect(closeDraft.status).toBe(409);

    // Create and publish openJobId
    const createOpen = await recAAgent.post('/api/jobs').send({
      title: `Platform Engineer ${RUN_ID}`,
      description: 'Design distributed TypeScript services and cloud infrastructure.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'contract',
      experienceMinYears: 3,
      experienceMaxYears: 7,
      skillsRequired: ['TypeScript', 'Node.js', 'Docker'],
    });
    openJobId = createOpen.body.data.job.id;

    // Edit job while ignoring client-supplied status
    const editRes = await recAAgent.put(`/api/jobs/${openJobId}`).send({
      title: `Senior Platform Engineer ${RUN_ID}`,
      description: 'Design distributed TypeScript services and cloud infrastructure.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'contract',
      experienceMinYears: 3,
      experienceMaxYears: 7,
      skillsRequired: ['TypeScript', 'Node.js', 'Docker'],
      status: 'open',
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.job.status).toBe('draft');

    // Cross-company recruiter cannot publish
    const crossPublish = await recBAgent.patch(`/api/jobs/${openJobId}/publish`);
    expect(crossPublish.status).toBe(403);

    // Publish draft -> open
    const pubRes = await recAAgent.patch(`/api/jobs/${openJobId}/publish`);
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.job.status).toBe('open');
    expect(pubRes.body.data.job.publishedAt).toBeTruthy();

    // Re-publishing open job returns 409
    const rePub = await recAAgent.patch(`/api/jobs/${openJobId}/publish`);
    expect(rePub.status).toBe(409);

    // Create and close closedJobId
    const createClosed = await recAAgent.post('/api/jobs').send({
      title: `Closed Role ${RUN_ID}`,
      description: 'This role will be published and immediately closed for testing.',
      location: 'Mumbai',
      skillsRequired: ['Python'],
    });
    closedJobId = createClosed.body.data.job.id;
    await recAAgent.patch(`/api/jobs/${closedJobId}/publish`);
    const closeRes = await recAAgent.patch(`/api/jobs/${closedJobId}/close`);
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.job.status).toBe('closed');
  }, 15000);

  it('filters open jobs accurately with pagination and never exposes draft/closed jobs or candidate data', async () => {
    const res = await cand1Agent.get(`/api/jobs?q=${RUN_ID}&workMode=remote&skill=Docker&page=1&limit=10`);
    expect(res.status).toBe(200);
    expect(res.body.data.jobs).toHaveLength(1);
    expect(res.body.data.jobs[0].id).toBe(openJobId);
    expect(res.body.data.jobs[0].company.id).toBe(companyAId);
    expect(res.body.data.pagination.limit).toBe(10);

    // Draft and closed jobs are hidden from search
    const allRes = await cand1Agent.get(`/api/jobs?q=${RUN_ID}`);
    const returnedIds = (allRes.body.data.jobs as Array<{ id: string }>).map((j) => j.id);
    expect(returnedIds).toContain(openJobId);
    expect(returnedIds).not.toContain(draftJobId);
    expect(returnedIds).not.toContain(closedJobId);

    // Limit > 50 rejected
    const badLimit = await cand1Agent.get('/api/jobs?limit=100');
    expect(badLimit.status).toBe(400);
  });

  it('enforces profile completeness, open-only applications, duplicate 409, and recruiter isolation', async () => {
    // Candidate without profile cannot apply
    const noProfileApply = await cand2Agent.post('/api/applications').send({ jobId: openJobId });
    expect(noProfileApply.status).toBe(400);
    expect(noProfileApply.body.error.code).toBe('PROFILE_INCOMPLETE');

    // Cannot apply to draft or closed jobs
    const draftApply = await cand1Agent.post('/api/applications').send({ jobId: draftJobId });
    expect(draftApply.status).toBe(409);
    expect(draftApply.body.error.code).toBe('JOB_NOT_OPEN');

    const closedApply = await cand1Agent.post('/api/applications').send({ jobId: closedJobId });
    expect(closedApply.status).toBe(409);
    expect(closedApply.body.error.code).toBe('JOB_NOT_OPEN');

    // Concurrent duplicate apply by cand1 -> one 201, one 409 ALREADY_APPLIED
    const [a1, a2] = await Promise.all([
      cand1Agent.post('/api/applications').send({ jobId: openJobId, coverNote: 'First attempt' }),
      cand1Agent.post('/api/applications').send({ jobId: openJobId, coverNote: 'Second attempt' }),
    ]);
    const applyStatuses = [a1.status, a2.status].sort((x, y) => x - y);
    expect(applyStatuses).toEqual([201, 409]);

    // Candidate sees only their own applications
    const cand1Apps = await cand1Agent.get('/api/applications/me');
    expect(cand1Apps.status).toBe(200);
    expect(cand1Apps.body.data.applications).toHaveLength(1);
    expect(cand1Apps.body.data.applications[0].resumeUrlSnapshot).toBe(
      'https://example.com/cand1-resume.pdf',
    );

    const cand2Apps = await cand2Agent.get('/api/applications/me');
    expect(cand2Apps.status).toBe(200);
    expect(cand2Apps.body.data.applications).toHaveLength(0);

    // Company A active recruiter can view applicants; Company B & pending recruiter get 403
    const appsA = await recAAgent.get(`/api/jobs/${openJobId}/applications`);
    expect(appsA.status).toBe(200);
    expect(appsA.body.data.applications).toHaveLength(1);
    expect(appsA.body.data.applications[0].email).toBe(CAND_1_EMAIL);

    const appsB = await recBAgent.get(`/api/jobs/${openJobId}/applications`);
    expect(appsB.status).toBe(403);

    const appsPending = await recPendingAgent.get(`/api/jobs/${openJobId}/applications`);
    expect(appsPending.status).toBe(403);
  }, 15000);

  it('handles concurrent apply vs close safely using SELECT ... FOR UPDATE', async () => {
    const createRace = await recAAgent.post('/api/jobs').send({
      title: `Concurrent Race Role ${RUN_ID}`,
      description: 'Testing concurrent apply vs close transaction locking.',
      location: 'Remote',
      skillsRequired: ['TypeScript'],
    });
    raceJobId = createRace.body.data.job.id;
    await recAAgent.patch(`/api/jobs/${raceJobId}/publish`);

    const [applyRes, closeRes] = await Promise.all([
      cand1Agent.post('/api/applications').send({ jobId: raceJobId }),
      recAAgent.patch(`/api/jobs/${raceJobId}/close`),
    ]);

    expect(closeRes.status).toBe(200);
    expect([201, 409]).toContain(applyRes.status);

    // After closure, any new apply must fail with 409 JOB_NOT_OPEN
    const postCloseApply = await cand1Agent.post('/api/applications').send({ jobId: raceJobId });
    expect([409]).toContain(postCloseApply.status);
  }, 15000);
});
