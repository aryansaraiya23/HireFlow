import { createHash } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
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
const REC_EMAIL = `m11p2-rec-${RUN_ID}@hireflow-m11p2-test.local`;
const PENDING_REC_EMAIL = `m11p2-pend-${RUN_ID}@hireflow-m11p2-test.local`;
const OTHER_REC_EMAIL = `m11p2-other-${RUN_ID}@hireflow-m11p2-test.local`;
const CAND_A_EMAIL = `m11p2-canda-${RUN_ID}@hireflow-m11p2-test.local`;
const CAND_B_EMAIL = `m11p2-candb-${RUN_ID}@hireflow-m11p2-test.local`;

function makePdf(tag: string): { buf: Buffer; hash: string } {
  const buf = Buffer.from(`%PDF-1.4\n% HireFlow M11 Phase 2: ${tag}\n1 0 obj<<>>endobj\n%%EOF\n`, 'utf8');
  const hash = createHash('sha256').update(buf).digest('hex');
  return { buf, hash };
}

function binaryParser(res: request.Response, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

describe('M11 Phase 2: Resume Upload, Validation, Replacement, Removal, View & Download', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const recAgent = request.agent(app);
  const pendingRecAgent = request.agent(app);
  const otherRecAgent = request.agent(app);
  const candAAgent = request.agent(app);
  const candBAgent = request.agent(app);

  let recUserId = '';
  let pendingRecUserId = '';
  let otherRecUserId = '';
  let candAUserId = '';
  let candBUserId = '';
  let companyId = '';
  let otherCompanyId = '';
  let job1Id = '';
  let job2Id = '';
  let job3Id = '';

  const emails = [REC_EMAIL, PENDING_REC_EMAIL, OTHER_REC_EMAIL, CAND_A_EMAIL, CAND_B_EMAIL];

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    const r1 = await recAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M11P2 Recruiter',
      email: REC_EMAIL,
      password: PASSWORD,
    });
    recUserId = r1.body.data.user.id;

    const rp = await pendingRecAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M11P2 Pending Recruiter',
      email: PENDING_REC_EMAIL,
      password: PASSWORD,
    });
    pendingRecUserId = rp.body.data.user.id;

    const ro = await otherRecAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M11P2 Other Recruiter',
      email: OTHER_REC_EMAIL,
      password: PASSWORD,
    });
    otherRecUserId = ro.body.data.user.id;

    const cA = await candAAgent.post('/api/auth/candidate/register').send({
      fullName: 'M11P2 Candidate A',
      email: CAND_A_EMAIL,
      password: PASSWORD,
    });
    candAUserId = cA.body.data.user.id;

    const cB = await candBAgent.post('/api/auth/candidate/register').send({
      fullName: 'M11P2 Candidate B',
      email: CAND_B_EMAIL,
      password: PASSWORD,
    });
    candBUserId = cB.body.data.user.id;

    await recAgent.put('/api/profiles/recruiter/me').send({
      fullName: 'M11P2 Recruiter',
      designation: 'Hiring Lead',
    });

    await candAAgent.put('/api/profiles/candidate/me').send({
      fullName: 'M11P2 Candidate A',
      location: 'Bengaluru, India',
      summary: 'Software engineer testing M11 Phase 2 private resume upload and download.',
      skills: ['TypeScript', 'PostgreSQL', 'Node.js'],
      resumeUrl: 'https://example.com/legacy-external.pdf',
      education: [],
      experience: [],
    });
    await candAAgent.patch('/api/profiles/candidate/me/availability').send({
      availability: 'actively_looking',
      isDiscoverable: true,
      allowInvitations: true,
    });

    await candBAgent.put('/api/profiles/candidate/me').send({
      fullName: 'M11P2 Candidate B',
      location: 'Pune, India',
      summary: 'Backend engineer testing cross-candidate resume isolation.',
      skills: ['Node.js', 'PostgreSQL'],
      education: [],
      experience: [],
    });

    const comp = await recAgent.post('/api/companies').send({
      name: `M11P2 Primary Co ${RUN_ID}`,
      industry: 'Software',
      description: 'Primary test company for M11 Phase 2.',
    });
    companyId = comp.body.data.company.id;

    // Pending recruiter requests to join (stays pending — must be denied resume access!)
    await pendingRecAgent.post(`/api/companies/${companyId}/join`);

    const otherComp = await otherRecAgent.post('/api/companies').send({
      name: `M11P2 Other Co ${RUN_ID}`,
      industry: 'Fintech',
      description: 'Other company for cross-company denial checks.',
    });
    otherCompanyId = otherComp.body.data.company.id;

    for (const [idx, title] of [
      `M11P2 Job One ${RUN_ID}`,
      `M11P2 Job Two ${RUN_ID}`,
      `M11P2 Job Three ${RUN_ID}`,
    ].entries()) {
      const created = await recAgent.post('/api/jobs').send({
        title,
        description: 'Backend role for M11 Phase 2 testing.',
        location: 'Bengaluru, India',
        workMode: 'remote',
        employmentType: 'full_time',
        experienceMinYears: 0,
        skillsRequired: ['TypeScript', 'PostgreSQL'],
        totalVacancies: 1,
      });
      const id = created.body.data.job.id as string;
      await recAgent.patch(`/api/jobs/${id}/publish`);
      if (idx === 0) job1Id = id;
      if (idx === 1) job2Id = id;
      if (idx === 2) job3Id = id;
    }
  }, 30000);

  afterAll(async () => {
    const db = getDb();
    const userIds = [recUserId, pendingRecUserId, otherRecUserId, candAUserId, candBUserId].filter(
      Boolean,
    );
    const jobIds = [job1Id, job2Id, job3Id].filter(Boolean);
    const compIds = [companyId, otherCompanyId].filter(Boolean);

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
    await db.delete(users).where(inArray(users.email, emails));

    process.env.JWT_SECRET = originalJwtSecret;
    await closeDatabase();
  }, 30000);

  it('rejects invalid MIME, spoofed signatures, empty, malformed, and oversized uploads', async () => {
    // Non-PDF MIME
    const txtRes = await candAAgent
      .post('/api/resumes/me')
      .attach('file', Buffer.from('hello world'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });
    expect(txtRes.status).toBe(415);
    expect(txtRes.body.error.code).toBe('INVALID_PDF_TYPE');

    // Spoofed application/pdf MIME with non-PDF bytes
    const spoofRes = await candAAgent
      .post('/api/resumes/me')
      .attach('file', Buffer.from('MZ fake executable payload'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(spoofRes.status).toBe(415);
    expect(spoofRes.body.error.code).toBe('INVALID_PDF_SIGNATURE');

    // Empty file
    const emptyRes = await candAAgent
      .post('/api/resumes/me')
      .attach('file', Buffer.alloc(0), {
        filename: 'empty.pdf',
        contentType: 'application/pdf',
      });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.error.code).toBe('EMPTY_FILE');

    // Malformed / truncated PDF (missing %%EOF)
    const truncRes = await candAAgent
      .post('/api/resumes/me')
      .attach('file', Buffer.from('%PDF-1.4\n% truncated content without trailer'), {
        filename: 'broken.pdf',
        contentType: 'application/pdf',
      });
    expect(truncRes.status).toBe(400);
    expect(truncRes.body.error.code).toBe('MALFORMED_PDF');

    // Oversized (> 2 MB)
    const oversized = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.alloc(2 * 1024 * 1024 + 64, 0x41),
      Buffer.from('\n%%EOF\n'),
    ]);
    const bigRes = await candAAgent
      .post('/api/resumes/me')
      .attach('file', oversized, {
        filename: 'huge.pdf',
        contentType: 'application/pdf',
      });
    expect(bigRes.status).toBe(413);
    expect(bigRes.body.error.code).toBe('FILE_TOO_LARGE');

    // Recruiter cannot upload candidate resume
    const recUpload = await recAgent
      .post('/api/resumes/me')
      .attach('file', makePdf('rec-denied').buf, {
        filename: 'rec.pdf',
        contentType: 'application/pdf',
      });
    expect(recUpload.status).toBe(403);
  }, 20000);

  it('handles immutable upload, unreferenced vs referenced replacement, explicit removal, re-upload, filename sanitization, and strict view/download auth', async () => {
    const db = getDb();
    const v1Pdf = makePdf('version-1-unreferenced');
    const v2Pdf = makePdf('version-2-applied');
    const v3Pdf = makePdf('version-3-after-replace');
    const v4Pdf = makePdf('version-4-reupload-after-remove');

    // Upload v1 with dangerous path traversal + header-injection chars in filename
    const up1 = await candAAgent
      .post('/api/resumes/me')
      .attach('file', v1Pdf.buf, {
        filename: '../../evil;"name\r\n.pdf',
        contentType: 'application/pdf',
      });
    expect(up1.status).toBe(201);
    const v1Id = up1.body.data.resume.id as string;
    expect(up1.body.data.resume.contentHash).toBe(v1Pdf.hash);
    expect(up1.body.data.resume.originalFilename).not.toContain('..');
    expect(up1.body.data.resume.originalFilename).not.toContain('/');
    expect(up1.body.data.resume.originalFilename).not.toContain(';');
    expect(up1.body.data.resume.originalFilename).not.toContain('"');
    expect(up1.body.data.resume.originalFilename).not.toContain('\r');
    expect(up1.body.data.resume.originalFilename.toLowerCase().endsWith('.pdf')).toBe(true);
    expect(JSON.stringify(up1.body)).not.toContain('fileData');
    expect(JSON.stringify(up1.body)).not.toContain('%PDF-');

    // Replace v1 (unreferenced) with v2 -> v1 MUST be hard-deleted
    const up2 = await candAAgent
      .post('/api/resumes/me')
      .attach('file', v2Pdf.buf, {
        filename: 'cand_a_v2.pdf',
        contentType: 'application/pdf',
      });
    expect(up2.status).toBe(201);
    const v2Id = up2.body.data.resume.id as string;
    expect(v2Id).not.toBe(v1Id);
    expect(up2.body.data.previousDeleted).toBe(true);
    expect(up2.body.data.previousPreserved).toBe(false);

    const v1Rows = await db.select({ id: candidateResumes.id }).from(candidateResumes).where(eq(candidateResumes.id, v1Id));
    expect(v1Rows).toHaveLength(0);

    // Candidate A applies to job1 with current resume v2 (and legacy resumeUrl preserved)
    const appRes = await candAAgent.post('/api/applications').send({ jobId: job1Id });
    expect(appRes.status).toBe(201);
    const app1Id = appRes.body.data.application.id as string;
    expect(appRes.body.data.application.resumeVersionId).toBe(v2Id);
    expect(appRes.body.data.application.resumeUrlSnapshot).toBe('https://example.com/legacy-external.pdf');

    // Replace v2 (referenced by app1) with v3 -> v2 MUST be preserved, app1 MUST still point to v2!
    const up3 = await candAAgent
      .post('/api/resumes/me')
      .attach('file', v3Pdf.buf, {
        filename: 'cand_a_v3.pdf',
        contentType: 'application/pdf',
      });
    expect(up3.status).toBe(201);
    const v3Id = up3.body.data.resume.id as string;
    expect(up3.body.data.previousDeleted).toBe(false);
    expect(up3.body.data.previousPreserved).toBe(true);

    // Candidate owner views & downloads their CURRENT resume (v3)
    const meView = await candAAgent.get('/api/resumes/me/view').buffer(true).parse(binaryParser);
    expect(meView.status).toBe(200);
    expect(meView.headers['content-type']).toBe('application/pdf');
    expect(meView.headers['content-disposition']).toContain('inline;');
    expect(meView.headers['cache-control']).toContain('no-store');
    expect(meView.headers['x-content-type-options']).toBe('nosniff');
    expect((meView.body as Buffer).equals(v3Pdf.buf)).toBe(true);

    const meDownload = await candAAgent.get('/api/resumes/me/download').buffer(true).parse(binaryParser);
    expect(meDownload.status).toBe(200);
    expect(meDownload.headers['content-disposition']).toContain('attachment;');
    expect((meDownload.body as Buffer).equals(v3Pdf.buf)).toBe(true);

    // Active recruiter views & downloads app1's resume -> MUST receive exact v2 bytes, NEVER current v3!
    const recView = await recAgent
      .get(`/api/resumes/applications/${app1Id}/view`)
      .buffer(true)
      .parse(binaryParser);
    expect(recView.status).toBe(200);
    expect(recView.headers['content-type']).toBe('application/pdf');
    expect(recView.headers['content-disposition']).toContain('inline;');
    expect(recView.headers['cache-control']).toContain('no-store');
    expect((recView.body as Buffer).equals(v2Pdf.buf)).toBe(true);

    const recDl = await recAgent
      .get(`/api/resumes/applications/${app1Id}/download`)
      .buffer(true)
      .parse(binaryParser);
    expect(recDl.status).toBe(200);
    expect(recDl.headers['content-disposition']).toContain('attachment;');
    expect((recDl.body as Buffer).equals(v2Pdf.buf)).toBe(true);

    // Unauthorized access checks: unauthenticated (401), other candidate (403), pending recruiter (403), other-company recruiter (403)
    const unauthMe = await request(app).get('/api/resumes/me');
    expect(unauthMe.status).toBe(401);
    const unauthView = await request(app).get(`/api/resumes/applications/${app1Id}/view`);
    expect(unauthView.status).toBe(401);
    const unauthDl = await request(app).get(`/api/resumes/applications/${app1Id}/download`);
    expect(unauthDl.status).toBe(401);

    const candBView = await candBAgent.get(`/api/resumes/applications/${app1Id}/view`);
    expect(candBView.status).toBe(403);
    const candBDl = await candBAgent.get(`/api/resumes/applications/${app1Id}/download`);
    expect(candBDl.status).toBe(403);

    // Candidate B calling /me/view gets 404 (never Candidate A's resume)
    const candBMeView = await candBAgent.get('/api/resumes/me/view');
    expect(candBMeView.status).toBe(404);

    const pendView = await pendingRecAgent.get(`/api/resumes/applications/${app1Id}/view`);
    expect(pendView.status).toBe(403);
    const pendDl = await pendingRecAgent.get(`/api/resumes/applications/${app1Id}/download`);
    expect(pendDl.status).toBe(403);

    const otherView = await otherRecAgent.get(`/api/resumes/applications/${app1Id}/download`);
    expect(otherView.status).toBe(403);

    // Verify metadata returned by application list endpoints points strictly to v2Id (never current v3Id)
    const candAppsRes = await candAAgent.get('/api/applications/me');
    expect(candAppsRes.status).toBe(200);
    const candApp1 = candAppsRes.body.data.applications.find((a: { id: string }) => a.id === app1Id);
    expect(candApp1.uploadedResume?.id).toBe(v2Id);
    expect(candApp1.uploadedResume?.originalFilename).toBe('cand_a_v2.pdf');

    const jobAppsRes = await recAgent.get(`/api/jobs/${job1Id}/applications`);
    expect(jobAppsRes.status).toBe(200);
    const recApp1 = jobAppsRes.body.data.applications.find(
      (a: { applicationId: string }) => a.applicationId === app1Id,
    );
    expect(recApp1.uploadedResume?.id).toBe(v2Id);
    expect(recApp1.resumeUrlSnapshot).toBe('https://example.com/legacy-external.pdf');

    // Capture effective embedding-control headers on /me/view (important for Vercel-to-Render cross-origin audit)
    expect(meView.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(meView.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(meView.headers['content-security-policy']).toContain("frame-ancestors 'self'");

    // Ordinary APIs NEVER return PDF bytes (fileData / file_data / %PDF-)
    for (const [agent, path] of [
      [candAAgent, '/api/resumes/me'],
      [candAAgent, '/api/profiles/candidate/me'],
      [candAAgent, '/api/applications/me'],
      [recAgent, `/api/jobs/${job1Id}/applications`],
      [recAgent, '/api/candidates/search?q=TypeScript'],
    ] as const) {
      const res = await agent.get(path);
      expect(res.status).toBe(200);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('fileData');
      expect(serialized).not.toContain('file_data');
      expect(serialized).not.toContain('%PDF-');
    }

    // Explicit removal of unreferenced current resume v3 -> pointer NULL & row hard-deleted!
    const remV3 = await candAAgent.delete('/api/resumes/me');
    expect(remV3.status).toBe(200);
    expect(remV3.body.data.removedVersionId).toBe(v3Id);
    expect(remV3.body.data.deleted).toBe(true);
    expect(remV3.body.data.preservedForApplications).toBe(false);

    const [profAfterRemove] = await db
      .select({
        currentResumeVersionId: candidateProfiles.currentResumeVersionId,
        resumeUrl: candidateProfiles.resumeUrl,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candAUserId));
    expect(profAfterRemove.currentResumeVersionId).toBeNull();
    expect(profAfterRemove.resumeUrl).toBe('https://example.com/legacy-external.pdf');

    const v3Rows = await db.select({ id: candidateResumes.id }).from(candidateResumes).where(eq(candidateResumes.id, v3Id));
    expect(v3Rows).toHaveLength(0);

    // Removing again when empty returns 404
    const remEmpty = await candAAgent.delete('/api/resumes/me');
    expect(remEmpty.status).toBe(404);

    // Re-upload after removal works cleanly (v4), apply to job2, then explicitly remove v4 -> MUST be preserved!
    const up4 = await candAAgent
      .post('/api/resumes/me')
      .attach('file', v4Pdf.buf, {
        filename: 'cand_a_v4.pdf',
        contentType: 'application/pdf',
      });
    expect(up4.status).toBe(201);
    const v4Id = up4.body.data.resume.id as string;

    const app2Res = await candAAgent.post('/api/applications').send({ jobId: job2Id });
    expect(app2Res.status).toBe(201);
    expect(app2Res.body.data.application.resumeVersionId).toBe(v4Id);

    const remV4 = await candAAgent.delete('/api/resumes/me');
    expect(remV4.status).toBe(200);
    expect(remV4.body.data.deleted).toBe(false);
    expect(remV4.body.data.preservedForApplications).toBe(true);

    const v4StillExists = await db.select({ id: candidateResumes.id }).from(candidateResumes).where(eq(candidateResumes.id, v4Id));
    expect(v4StillExists).toHaveLength(1);

    // Applying with no current resume sets resumeVersionId = NULL
    const app3Res = await candAAgent.post('/api/applications').send({ jobId: job3Id });
    expect(app3Res.status).toBe(201);
    const app3Id = app3Res.body.data.application.id as string;
    expect(app3Res.body.data.application.resumeVersionId).toBeNull();

    const app3View = await recAgent.get(`/api/resumes/applications/${app3Id}/view`);
    expect(app3View.status).toBe(404);
    expect(app3View.body.error.code).toBe('RESUME_NOT_FOUND');

    const app3Dl = await recAgent.get(`/api/resumes/applications/${app3Id}/download`);
    expect(app3Dl.status).toBe(404);
    expect(app3Dl.body.error.code).toBe('RESUME_NOT_FOUND');
  }, 30000);

  it('serializes concurrent application submission with resume replacement and removal', async () => {
    const db = getDb();
    const racePdf = makePdf('race-initial');
    const raceReplacePdf = makePdf('race-replacement');

    const initUp = await candBAgent
      .post('/api/resumes/me')
      .attach('file', racePdf.buf, {
        filename: 'race_b.pdf',
        contentType: 'application/pdf',
      });
    expect(initUp.status).toBe(201);
    const initId = initUp.body.data.resume.id as string;

    // Concurrent apply to job1 + replace resume
    const [applyRes, replaceRes] = await Promise.all([
      candBAgent.post('/api/applications').send({ jobId: job1Id }),
      candBAgent.post('/api/resumes/me').attach('file', raceReplacePdf.buf, {
        filename: 'race_b_new.pdf',
        contentType: 'application/pdf',
      }),
    ]);

    expect(applyRes.status).toBe(201);
    expect(replaceRes.status).toBe(201);
    const appliedVersionId = applyRes.body.data.application.resumeVersionId as string | null;
    const newVersionId = replaceRes.body.data.resume.id as string;
    expect([initId, newVersionId]).toContain(appliedVersionId);

    // Referenced version must still exist cleanly in candidate_resumes
    const [row] = await db
      .select({ id: candidateResumes.id })
      .from(candidateResumes)
      .where(eq(candidateResumes.id, appliedVersionId!));
    expect(row?.id).toBe(appliedVersionId);

    // Concurrent apply to job2 + remove resume
    const [apply2Res, removeRes] = await Promise.all([
      candBAgent.post('/api/applications').send({ jobId: job2Id }),
      candBAgent.delete('/api/resumes/me'),
    ]);
    expect(apply2Res.status).toBe(201);
    expect(removeRes.status).toBe(200);
    const applied2VersionId = apply2Res.body.data.application.resumeVersionId as string | null;
    if (applied2VersionId !== null) {
      const [row2] = await db
        .select({ id: candidateResumes.id })
        .from(candidateResumes)
        .where(eq(candidateResumes.id, applied2VersionId));
      expect(row2?.id).toBe(applied2VersionId);
    }
  }, 25000);
});
