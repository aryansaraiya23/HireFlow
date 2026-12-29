import { createHash } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import {
  applications,
  candidateProfiles,
  candidateResumes,
  companies,
  companyMembers,
  jobs,
  users,
} from '../src/db/schema.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const PASSWORD = 'StrongPassword123';
const REC_EMAIL = `m11p1-rec-${RUN_ID}@hireflow-m11-test.local`;
const SOLE_REC_EMAIL = `m11p1-sole-${RUN_ID}@hireflow-m11-test.local`;
const CAND_A_EMAIL = `m11p1-canda-${RUN_ID}@hireflow-m11-test.local`;
const CAND_B_EMAIL = `m11p1-candb-${RUN_ID}@hireflow-m11-test.local`;
const CAND_DIRECT_EMAIL = `m11p1-direct-${RUN_ID}@hireflow-m11-test.local`;

function makePdfBuffer(tag: string): { buf: Buffer; hash: string } {
  const buf = Buffer.from(`%PDF-1.4\n% HireFlow M11 test payload: ${tag}\n%%EOF\n`, 'utf8');
  const hash = createHash('sha256').update(buf).digest('hex');
  return { buf, hash };
}

function getPgErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const rec = err as { code?: string; cause?: { code?: string } };
  return rec.code ?? rec.cause?.code;
}

describe('M11 Phase 1: Resume Storage & Versioning Foundation', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const recAgent = request.agent(app);
  const soleRecAgent = request.agent(app);
  const candAAgent = request.agent(app);
  const candBAgent = request.agent(app);
  const candDirectAgent = request.agent(app);

  let recUserId = '';
  let soleRecUserId = '';
  let candAUserId = '';
  let candBUserId = '';
  let candDirectUserId = '';
  let companyId = '';
  let soleCompanyId = '';
  let job1Id = '';
  let job2Id = '';
  let soleJobId = '';
  let zeroAppJobId = '';

  const cleanupUserEmails = [REC_EMAIL, SOLE_REC_EMAIL, CAND_A_EMAIL, CAND_B_EMAIL, CAND_DIRECT_EMAIL];

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    const r1 = await recAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M11 Recruiter',
      email: REC_EMAIL,
      password: PASSWORD,
    });
    recUserId = r1.body.data.user.id;

    const r2 = await soleRecAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M11 Sole Recruiter',
      email: SOLE_REC_EMAIL,
      password: PASSWORD,
    });
    soleRecUserId = r2.body.data.user.id;

    const cA = await candAAgent.post('/api/auth/candidate/register').send({
      fullName: 'M11 Candidate A',
      email: CAND_A_EMAIL,
      password: PASSWORD,
    });
    candAUserId = cA.body.data.user.id;

    const cB = await candBAgent.post('/api/auth/candidate/register').send({
      fullName: 'M11 Candidate B',
      email: CAND_B_EMAIL,
      password: PASSWORD,
    });
    candBUserId = cB.body.data.user.id;

    const cD = await candDirectAgent.post('/api/auth/candidate/register').send({
      fullName: 'M11 Direct Delete Candidate',
      email: CAND_DIRECT_EMAIL,
      password: PASSWORD,
    });
    candDirectUserId = cD.body.data.user.id;

    await recAgent.put('/api/profiles/recruiter/me').send({
      fullName: 'M11 Recruiter',
      designation: 'Hiring Lead',
    });
    await soleRecAgent.put('/api/profiles/recruiter/me').send({
      fullName: 'M11 Sole Recruiter',
      designation: 'Founder',
    });

    await candAAgent.put('/api/profiles/candidate/me').send({
      fullName: 'M11 Candidate A',
      location: 'Bengaluru, India',
      summary: 'Full-stack engineer testing M11 resume versioning and integrity.',
      skills: ['TypeScript', 'PostgreSQL'],
      resumeUrl: 'https://example.com/legacy-cand-a.pdf',
      education: [],
      experience: [],
    });
    await candAAgent.patch('/api/profiles/candidate/me/availability').send({
      availability: 'actively_looking',
      isDiscoverable: true,
      allowInvitations: true,
    });

    await candBAgent.put('/api/profiles/candidate/me').send({
      fullName: 'M11 Candidate B',
      location: 'Mumbai, India',
      summary: 'Backend engineer testing cross-candidate resume FK protection.',
      skills: ['Node.js', 'PostgreSQL'],
      education: [],
      experience: [],
    });

    await candDirectAgent.put('/api/profiles/candidate/me').send({
      fullName: 'M11 Direct Delete Candidate',
      location: 'Pune, India',
      summary: 'Candidate used to test direct SQL DELETE FROM users behavior.',
      skills: ['SQL'],
      education: [],
      experience: [],
    });

    const comp = await recAgent.post('/api/companies').send({
      name: `M11 Primary Co ${RUN_ID}`,
      industry: 'Software',
      description: 'Primary test company for M11 Phase 1.',
    });
    companyId = comp.body.data.company.id;

    const soleComp = await soleRecAgent.post('/api/companies').send({
      name: `M11 Sole Co ${RUN_ID}`,
      industry: 'Software',
      description: 'Sole-member company deleted during M11 Phase 1 testing.',
    });
    soleCompanyId = soleComp.body.data.company.id;

    for (const [agent, title] of [
      [recAgent, `M11 Job One ${RUN_ID}`],
      [recAgent, `M11 Job Two ${RUN_ID}`],
      [recAgent, `M11 Zero App Job ${RUN_ID}`],
      [soleRecAgent, `M11 Sole Job ${RUN_ID}`],
    ] as const) {
      const created = await agent.post('/api/jobs').send({
        title,
        description: 'Engineering role for M11 Phase 1 schema verification.',
        location: 'Bengaluru, India',
        workMode: 'remote',
        employmentType: 'full_time',
        experienceMinYears: 0,
        skillsRequired: ['TypeScript', 'PostgreSQL'],
        totalVacancies: 1,
      });
      const id = created.body.data.job.id as string;
      await agent.patch(`/api/jobs/${id}/publish`);
      if (title.includes('Job One')) job1Id = id;
      if (title.includes('Job Two')) job2Id = id;
      if (title.includes('Zero App')) zeroAppJobId = id;
      if (title.includes('Sole Job')) soleJobId = id;
    }
  }, 30000);

  afterAll(async () => {
    const db = getDb();
    const userIds = [recUserId, soleRecUserId, candAUserId, candBUserId, candDirectUserId].filter(
      Boolean,
    );
    const jobIds = [job1Id, job2Id, soleJobId, zeroAppJobId].filter(Boolean);
    const compIds = [companyId, soleCompanyId].filter(Boolean);

    if (userIds.length > 0) {
      await db.delete(applications).where(inArray(applications.candidateUserId, userIds));
      await db.delete(candidateProfiles).where(inArray(candidateProfiles.userId, userIds));
    }
    if (jobIds.length > 0) {
      await db.delete(jobs).where(inArray(jobs.id, jobIds));
    }
    if (compIds.length > 0) {
      await db.delete(companyMembers).where(inArray(companyMembers.companyId, compIds));
      await db.delete(companies).where(inArray(companies.id, compIds));
    }
    await db.delete(users).where(inArray(users.email, cleanupUserEmails));

    process.env.JWT_SECRET = originalJwtSecret;
    await closeDatabase();
  }, 30000);

  it('supports multiple immutable versions, zero-or-one current resume, shared app references, legacy URLs, and cross-candidate FK rejection', async () => {
    const db = getDb();
    const pdf1 = makePdfBuffer('cand-a-v1');
    const pdf2 = makePdfBuffer('cand-a-v2');
    const pdf3 = makePdfBuffer('cand-a-unreferenced');
    const pdfB = makePdfBuffer('cand-b-v1');

    // Initially zero current resume
    const [initialProfile] = await db
      .select({ currentResumeVersionId: candidateProfiles.currentResumeVersionId })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candAUserId));
    expect(initialProfile.currentResumeVersionId).toBeNull();

    // Insert multiple versions for Candidate A + one for Candidate B
    const [v1] = await db
      .insert(candidateResumes)
      .values({
        candidateUserId: candAUserId,
        originalFilename: 'cand_a_v1.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdf1.buf.length,
        contentHash: pdf1.hash,
        fileData: pdf1.buf,
      })
      .returning({ id: candidateResumes.id });

    const [v2] = await db
      .insert(candidateResumes)
      .values({
        candidateUserId: candAUserId,
        originalFilename: 'cand_a_v2.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdf2.buf.length,
        contentHash: pdf2.hash,
        fileData: pdf2.buf,
      })
      .returning({ id: candidateResumes.id });

    const [v3Unused] = await db
      .insert(candidateResumes)
      .values({
        candidateUserId: candAUserId,
        originalFilename: 'cand_a_v3.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdf3.buf.length,
        contentHash: pdf3.hash,
        fileData: pdf3.buf,
      })
      .returning({ id: candidateResumes.id });

    const [vB] = await db
      .insert(candidateResumes)
      .values({
        candidateUserId: candBUserId,
        originalFilename: 'cand_b_v1.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdfB.buf.length,
        contentHash: pdfB.hash,
        fileData: pdfB.buf,
      })
      .returning({ id: candidateResumes.id });

    // Point Candidate A's current resume to v1, then replace with v2 (v1 remains unchanged)
    await db
      .update(candidateProfiles)
      .set({ currentResumeVersionId: v1.id })
      .where(eq(candidateProfiles.userId, candAUserId));

    // Create two applications for Candidate A sharing v1 (no uniqueness constraint, no byte duplication)
    const [app1] = await db
      .insert(applications)
      .values({
        jobId: job1Id,
        candidateUserId: candAUserId,
        resumeVersionId: v1.id,
        resumeUrlSnapshot: 'https://example.com/legacy-cand-a.pdf',
      })
      .returning({ id: applications.id, resumeVersionId: applications.resumeVersionId });

    const [app2] = await db
      .insert(applications)
      .values({
        jobId: job2Id,
        candidateUserId: candAUserId,
        resumeVersionId: v1.id,
      })
      .returning({ id: applications.id, resumeVersionId: applications.resumeVersionId });

    expect(app1.resumeVersionId).toBe(v1.id);
    expect(app2.resumeVersionId).toBe(v1.id);

    // Replace current resume with v2 -> existing application snapshots stay on v1
    await db
      .update(candidateProfiles)
      .set({ currentResumeVersionId: v2.id })
      .where(eq(candidateProfiles.userId, candAUserId));

    const [v1Check] = await db
      .select({ contentHash: candidateResumes.contentHash, fileData: candidateResumes.fileData })
      .from(candidateResumes)
      .where(eq(candidateResumes.id, v1.id));
    expect(v1Check.contentHash).toBe(pdf1.hash);
    expect(v1Check.fileData.equals(pdf1.buf)).toBe(true);

    const [app1After] = await db
      .select({ resumeVersionId: applications.resumeVersionId })
      .from(applications)
      .where(eq(applications.id, app1.id));
    expect(app1After.resumeVersionId).toBe(v1.id);

    // Cross-candidate FK rejection on candidate_profiles.current_resume_version_id
    let crossProfileErr: unknown = null;
    try {
      await db
        .update(candidateProfiles)
        .set({ currentResumeVersionId: vB.id })
        .where(eq(candidateProfiles.userId, candAUserId));
    } catch (err) {
      crossProfileErr = err;
    }
    expect(getPgErrorCode(crossProfileErr)).toBe('23503');

    // Cross-candidate FK rejection on applications.resume_version_id (via direct SQL)
    let crossAppErr: unknown = null;
    try {
      await db.execute(sql`
        INSERT INTO applications (job_id, candidate_user_id, resume_version_id)
        VALUES (${soleJobId}, ${candAUserId}, ${vB.id})
      `);
    } catch (err) {
      crossAppErr = err;
    }
    expect(getPgErrorCode(crossAppErr)).toBe('23503');

    // Legacy no-resume application for Candidate B remains valid
    const legacyApply = await candBAgent.post('/api/applications').send({ jobId: job1Id });
    expect(legacyApply.status).toBe(201);
    const [legacyRow] = await db
      .select({ resumeVersionId: applications.resumeVersionId })
      .from(applications)
      .where(eq(applications.id, legacyApply.body.data.application.id));
    expect(legacyRow.resumeVersionId).toBeNull();

    // ON DELETE NO ACTION blocks deleting app-referenced v1 and current-resume v2
    let delV1Err: unknown = null;
    try {
      await db.delete(candidateResumes).where(eq(candidateResumes.id, v1.id));
    } catch (err) {
      delV1Err = err;
    }
    expect(getPgErrorCode(delV1Err)).toBe('23503');

    let delV2Err: unknown = null;
    try {
      await db.delete(candidateResumes).where(eq(candidateResumes.id, v2.id));
    } catch (err) {
      delV2Err = err;
    }
    expect(getPgErrorCode(delV2Err)).toBe('23503');

    // Unreferenced, non-current v3Unused CAN be deleted cleanly
    const deletedUnused = await db
      .delete(candidateResumes)
      .where(eq(candidateResumes.id, v3Unused.id))
      .returning({ id: candidateResumes.id });
    expect(deletedUnused).toHaveLength(1);

    // Ordinary API queries NEVER return PDF bytes (fileData / file_data / %PDF-)
    const profRes = await candAAgent.get('/api/profiles/candidate/me');
    expect(profRes.status).toBe(200);
    expect(JSON.stringify(profRes.body)).not.toContain('fileData');
    expect(JSON.stringify(profRes.body)).not.toContain('file_data');
    expect(JSON.stringify(profRes.body)).not.toContain('%PDF-');
    expect(profRes.body.data.profile.resumeUrl).toBe('https://example.com/legacy-cand-a.pdf');

    const appsRes = await candAAgent.get('/api/applications/me');
    expect(appsRes.status).toBe(200);
    expect(JSON.stringify(appsRes.body)).not.toContain('fileData');
    expect(JSON.stringify(appsRes.body)).not.toContain('file_data');
    expect(JSON.stringify(appsRes.body)).not.toContain('%PDF-');

    const applicantsRes = await recAgent.get(`/api/jobs/${job1Id}/applications`);
    expect(applicantsRes.status).toBe(200);
    expect(JSON.stringify(applicantsRes.body)).not.toContain('fileData');
    expect(JSON.stringify(applicantsRes.body)).not.toContain('file_data');
    expect(JSON.stringify(applicantsRes.body)).not.toContain('%PDF-');

    const searchRes = await recAgent.get('/api/candidates/search?q=TypeScript');
    expect(searchRes.status).toBe(200);
    expect(JSON.stringify(searchRes.body)).not.toContain('fileData');
    expect(JSON.stringify(searchRes.body)).not.toContain('file_data');

    // Job deletion with resume-referencing application is still blocked with 409 JOB_HAS_APPLICATIONS
    const delJobWithApp = await recAgent.delete(`/api/jobs/${job1Id}`);
    expect(delJobWithApp.status).toBe(409);
    expect(delJobWithApp.body.error.code).toBe('JOB_HAS_APPLICATIONS');

    // Zero-app job deletion succeeds without touching candidate resumes
    const delZeroJob = await recAgent.delete(`/api/jobs/${zeroAppJobId}`);
    expect(delZeroJob.status).toBe(200);
    const [v1StillThere] = await db
      .select({ id: candidateResumes.id })
      .from(candidateResumes)
      .where(eq(candidateResumes.id, v1.id));
    expect(v1StillThere.id).toBe(v1.id);

    // Database-level immutability: reject UPDATE on file_data and metadata
    let updateFileErr: unknown = null;
    try {
      await db
        .update(candidateResumes)
        .set({ fileData: pdf2.buf })
        .where(eq(candidateResumes.id, v1.id));
    } catch (err) {
      updateFileErr = err;
    }
    expect(getPgErrorCode(updateFileErr)).toBe('P0001');

    let updateMetaErr: unknown = null;
    try {
      await db
        .update(candidateResumes)
        .set({
          originalFilename: 'tampered.pdf',
          sizeBytes: pdf2.buf.length,
          contentHash: pdf2.hash,
        })
        .where(eq(candidateResumes.id, v1.id));
    } catch (err) {
      updateMetaErr = err;
    }
    expect(getPgErrorCode(updateMetaErr)).toBe('P0001');

    let updateNoopErr: unknown = null;
    try {
      await db.execute(sql`
        UPDATE candidate_resumes
        SET original_filename = original_filename
        WHERE id = ${v1.id}
      `);
    } catch (err) {
      updateNoopErr = err;
    }
    expect(getPgErrorCode(updateNoopErr)).toBe('P0001');

    const [v1Immutable] = await db
      .select({
        originalFilename: candidateResumes.originalFilename,
        contentHash: candidateResumes.contentHash,
        sizeBytes: candidateResumes.sizeBytes,
        fileData: candidateResumes.fileData,
      })
      .from(candidateResumes)
      .where(eq(candidateResumes.id, v1.id));
    expect(v1Immutable.originalFilename).toBe('cand_a_v1.pdf');
    expect(v1Immutable.contentHash).toBe(pdf1.hash);
    expect(v1Immutable.sizeBytes).toBe(pdf1.buf.length);
    expect(v1Immutable.fileData.equals(pdf1.buf)).toBe(true);

    // Check constraints reject invalid MIME, oversized file, and malformed SHA-256
    let badMimeErr: unknown = null;
    try {
      await db.execute(sql`
        INSERT INTO candidate_resumes (candidate_user_id, original_filename, mime_type, size_bytes, content_hash, file_data)
        VALUES (${candBUserId}, 'bad.txt', 'text/plain', 10, ${pdfB.hash}, ${pdfB.buf})
      `);
    } catch (err) {
      badMimeErr = err;
    }
    expect(getPgErrorCode(badMimeErr)).toBe('23514');

    let oversizedErr: unknown = null;
    try {
      await db.execute(sql`
        INSERT INTO candidate_resumes (candidate_user_id, original_filename, mime_type, size_bytes, content_hash, file_data)
        VALUES (${candBUserId}, 'huge.pdf', 'application/pdf', 2097153, ${pdfB.hash}, ${pdfB.buf})
      `);
    } catch (err) {
      oversizedErr = err;
    }
    expect(getPgErrorCode(oversizedErr)).toBe('23514');
  }, 30000);

  it('supports sole-member company deletion and candidate account deletion (both API and direct SQL) when resumes are referenced', async () => {
    const db = getDb();
    const pdfSole = makePdfBuffer('cand-a-sole-job');
    const pdfDirect = makePdfBuffer('cand-direct-v1');

    // Candidate B adds a resume and applies to the sole-member company's job
    const [vBSole] = await db
      .insert(candidateResumes)
      .values({
        candidateUserId: candBUserId,
        originalFilename: 'cand_b_sole.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdfSole.buf.length,
        contentHash: pdfSole.hash,
        fileData: pdfSole.buf,
      })
      .returning({ id: candidateResumes.id });

    await db
      .update(candidateProfiles)
      .set({ currentResumeVersionId: vBSole.id })
      .where(eq(candidateProfiles.userId, candBUserId));

    await db.insert(applications).values({
      jobId: soleJobId,
      candidateUserId: candBUserId,
      resumeVersionId: vBSole.id,
    });

    // 1. Sole-active-recruiter company deletion succeeds and preserves Candidate B's resume!
    const soleDel = await soleRecAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: PASSWORD,
    });
    expect(soleDel.status).toBe(200);

    const [candBResumeAfter] = await db
      .select({ id: candidateResumes.id })
      .from(candidateResumes)
      .where(eq(candidateResumes.id, vBSole.id));
    expect(candBResumeAfter.id).toBe(vBSole.id);

    // 2. Candidate B account deletion via API (current resume set + existing app on job1)
    const candBDel = await candBAgent.delete('/api/auth/account').send({
      confirmation: 'DELETE',
      password: PASSWORD,
    });
    expect(candBDel.status).toBe(200);

    const candBResumesLeft = await db
      .select({ id: candidateResumes.id })
      .from(candidateResumes)
      .where(eq(candidateResumes.candidateUserId, candBUserId));
    expect(candBResumesLeft).toHaveLength(0);

    // 3. Direct SQL DELETE FROM users with ON DELETE NO ACTION + sibling ON DELETE CASCADE
    const [vDirect] = await db
      .insert(candidateResumes)
      .values({
        candidateUserId: candDirectUserId,
        originalFilename: 'cand_direct.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdfDirect.buf.length,
        contentHash: pdfDirect.hash,
        fileData: pdfDirect.buf,
      })
      .returning({ id: candidateResumes.id });

    await db
      .update(candidateProfiles)
      .set({ currentResumeVersionId: vDirect.id })
      .where(eq(candidateProfiles.userId, candDirectUserId));

    await db.insert(applications).values({
      jobId: job1Id,
      candidateUserId: candDirectUserId,
      resumeVersionId: vDirect.id,
    });

    await db.delete(users).where(eq(users.id, candDirectUserId));

    const directLeft = await db
      .select({ id: candidateResumes.id })
      .from(candidateResumes)
      .where(eq(candidateResumes.id, vDirect.id));
    expect(directLeft).toHaveLength(0);
  }, 30000);
});
