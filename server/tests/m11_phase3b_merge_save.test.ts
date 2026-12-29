import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { candidateProfiles, candidateResumes, users } from '../src/db/schema.js';
import { setEmbeddingProviderOverride } from '../src/services/embedding.service.js';
import {
  setResumeExtractionProviderOverride,
  type ResumeExtractionProvider,
} from '../src/services/resume-extraction.service.js';
import {
  mergeEducationEntries,
  mergeExperienceEntries,
  mergeSkills,
} from '../src/utils/resumeMerge.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const PASSWORD = 'StrongPassword123';
const CAND_A_EMAIL = `m11p3b-canda-${RUN_ID}@hireflow-m11p3b-test.local`;
const CAND_B_EMAIL = `m11p3b-candb-${RUN_ID}@hireflow-m11p3b-test.local`;

function escapePdf(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildResumePdf(lines: string[]): Buffer {
  const ops = ['BT /F1 11 Tf 40 760 Td 15 TL'];
  lines.forEach((l, i) => ops.push(i === 0 ? `(${escapePdf(l)}) Tj` : `T* (${escapePdf(l)}) Tj`));
  ops.push('ET');
  const stream = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

describe('M11 Phase 3B: Merge & Deduplication Rules', () => {
  it('deduplicates skills case-insensitively and handles replace vs append idempotently', () => {
    const appended = mergeSkills(['TypeScript', 'PostgreSQL'], [' typescript ', 'Node.js', 'node.js'], 'append');
    expect(appended.merged).toEqual(['TypeScript', 'PostgreSQL', 'Node.js']);
    expect(appended.skippedDuplicates).toBe(2);
    expect(appended.changed).toBe(true);

    const noop = mergeSkills(['TypeScript', 'PostgreSQL'], ['typescript', ' POSTGRESQL '], 'append');
    expect(noop.merged).toEqual(['TypeScript', 'PostgreSQL']);
    expect(noop.skippedDuplicates).toBe(2);
    expect(noop.changed).toBe(false);

    const replaced = mergeSkills(['OldSkill'], ['React', 'react', 'CSS'], 'replace');
    expect(replaced.merged).toEqual(['React', 'CSS']);
    expect(replaced.changed).toBe(true);
  });

  it('deduplicates only exact trimmed experience & education entries while preserving similar distinct ones', () => {
    const existingExp = [
      { company: 'Acme', title: 'Engineer', startDate: '2022', endDate: '2024', description: 'Built APIs' },
    ];
    const incomingExp = [
      { company: ' Acme ', title: 'Engineer', startDate: '2022', endDate: '2024', description: 'Built APIs' }, // exact dup
      { company: 'Acme', title: 'Senior Engineer', startDate: '2024', endDate: 'Present', description: 'Led APIs' }, // distinct promotion!
    ];
    const expMerged = mergeExperienceEntries(existingExp, incomingExp, 'append');
    expect(expMerged.merged).toHaveLength(2);
    expect(expMerged.skippedDuplicates).toBe(1);
    expect(expMerged.changed).toBe(true);

    const expNoop = mergeExperienceEntries(existingExp, [incomingExp[0]], 'append');
    expect(expNoop.changed).toBe(false);

    const existingEdu = [
      { institution: 'NIT', degree: 'B.Tech', fieldOfStudy: 'CS', startYear: '2018', endYear: '2022' },
    ];
    const incomingEdu = [
      { institution: ' NIT ', degree: 'B.Tech', fieldOfStudy: 'CS', startYear: '2018', endYear: '2022' }, // exact dup
      { institution: 'NIT', degree: 'M.Tech', fieldOfStudy: 'CS', startYear: '2022', endYear: '2024' }, // distinct degree!
    ];
    const eduMerged = mergeEducationEntries(existingEdu, incomingEdu, 'append');
    expect(eduMerged.merged).toHaveLength(2);
    expect(eduMerged.skippedDuplicates).toBe(1);
  });
});

describe('M11 Phase 3B: Consent Enforcement, Atomic Stale-Version Saving & Embedding Freshness', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const candAAgent = request.agent(app);
  const candBAgent = request.agent(app);

  let candAUserId = '';
  let candBUserId = '';
  let v1Id = '';
  let v2Id = '';

  const pdfV1 = buildResumePdf([
    'Phase3B Candidate',
    'SUMMARY',
    'Backend engineer focused on TypeScript APIs.',
    'SKILLS',
    'TypeScript, Node.js, PostgreSQL',
  ]);
  const pdfV2 = buildResumePdf([
    'Phase3B Candidate',
    'SUMMARY',
    'Updated resume summary for version two.',
    'SKILLS',
    'Go, PostgreSQL',
  ]);

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    // Ensure automated tests never trigger real Gemini embedding calls in the background
    setEmbeddingProviderOverride('disabled');

    const cA = await candAAgent.post('/api/auth/candidate/register').send({
      fullName: 'Phase3B Candidate A',
      email: CAND_A_EMAIL,
      password: PASSWORD,
    });
    candAUserId = cA.body.data.user.id;

    const cB = await candBAgent.post('/api/auth/candidate/register').send({
      fullName: 'Phase3B Candidate B',
      email: CAND_B_EMAIL,
      password: PASSWORD,
    });
    candBUserId = cB.body.data.user.id;

    await candAAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Phase3B Candidate A',
      location: 'Bengaluru, India',
      summary: 'Original manual summary that stays untouched unless selected.',
      skills: ['TypeScript', 'SQL'],
      experience: [
        { company: 'InitCorp', title: 'Junior Dev', startDate: '2020', endDate: '2022', description: 'Maintained services' },
      ],
      education: [
        { institution: 'State Univ', degree: 'B.Sc', fieldOfStudy: 'CS', startYear: '2016', endYear: '2020' },
      ],
    });

    await candBAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Phase3B Candidate B',
      location: 'Mumbai, India',
      summary: 'Candidate B profile for cross-candidate ownership tests.',
      skills: ['Python'],
      education: [],
      experience: [],
    });

    const up = await candAAgent
      .post('/api/resumes/me')
      .attach('file', pdfV1, { filename: 'v1.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    v1Id = up.body.data.resume.id;
  }, 30000);

  afterEach(() => {
    setResumeExtractionProviderOverride(undefined);
  });

  afterAll(async () => {
    setEmbeddingProviderOverride(null);
    const db = getDb();
    const userIds = [candAUserId, candBUserId].filter(Boolean);
    if (userIds.length > 0) {
      await db.delete(candidateProfiles).where(inArray(candidateProfiles.userId, userIds));
      await db.delete(candidateResumes).where(inArray(candidateResumes.candidateUserId, userIds));
    }
    await db.delete(users).where(inArray(users.email, [CAND_A_EMAIL, CAND_B_EMAIL]));
    process.env.JWT_SECRET = originalJwtSecret;
    await closeDatabase();
  }, 30000);

  it('enforces explicit processingMode & Gemini consent on the backend (deterministic never calls Gemini)', async () => {
    let geminiCalls = 0;
    const spyProvider: ResumeExtractionProvider = {
      modelName: 'gemini-3.5-flash-lite',
      async extract() {
        geminiCalls += 1;
        return {
          summary: 'Gemini summary suggestion.',
          skills: ['TypeScript', 'Docker'],
          experience: [],
          education: [],
        };
      },
    };
    setResumeExtractionProviderOverride(spyProvider);

    // 1. Missing processingMode -> 400 VALIDATION_ERROR, Gemini not called
    const missingMode = await candAAgent.post('/api/resumes/me/extract').send({});
    expect(missingMode.status).toBe(400);
    expect(geminiCalls).toBe(0);

    // 2. Gemini without explicit consent -> 400 GEMINI_CONSENT_REQUIRED, Gemini not called
    const noConsent = await candAAgent
      .post('/api/resumes/me/extract')
      .send({ processingMode: 'gemini' });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.error.code).toBe('GEMINI_CONSENT_REQUIRED');
    expect(geminiCalls).toBe(0);

    const falseConsent = await candAAgent
      .post('/api/resumes/me/extract')
      .send({ processingMode: 'gemini', geminiConsentAccepted: false });
    expect(falseConsent.status).toBe(400);
    expect(falseConsent.body.error.code).toBe('GEMINI_CONSENT_REQUIRED');
    expect(geminiCalls).toBe(0);

    // 3. Explicit deterministic mode NEVER calls Gemini even when provider is configured
    const detRes = await candAAgent
      .post('/api/resumes/me/extract')
      .send({ processingMode: 'deterministic' });
    expect(detRes.status).toBe(200);
    expect(detRes.body.data.source).toBe('deterministic');
    expect(detRes.body.data.fallbackReason).toBeNull();
    expect(detRes.body.data.privacyNotice.externalProcessing).toBe(false);
    expect(geminiCalls).toBe(0);

    // 4. Explicit Gemini consent invokes Gemini path
    const gemRes = await candAAgent
      .post('/api/resumes/me/extract')
      .send({ processingMode: 'gemini', geminiConsentAccepted: true });
    expect(gemRes.status).toBe(200);
    expect(gemRes.body.data.source).toBe('gemini');
    expect(gemRes.body.data.resumeVersionId).toBe(v1Id);
    expect(geminiCalls).toBe(1);
  }, 25000);

  it('supports backward-compatible manual edits, selective merge saves, no-op embedding preservation, stale-version 409, and cross-candidate rejection', async () => {
    const db = getDb();

    // 1. Ordinary manual edit without expectedResumeVersionId still works unchanged
    const manualRes = await candAAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Phase3B Candidate A',
      location: 'Bengaluru, India',
      summary: 'Original manual summary that stays untouched unless selected.',
      skills: ['TypeScript', 'SQL'],
      experience: [
        { company: 'InitCorp', title: 'Junior Dev', startDate: '2020', endDate: '2022', description: 'Maintained services' },
      ],
      education: [
        { institution: 'State Univ', degree: 'B.Sc', fieldOfStudy: 'CS', startYear: '2016', endYear: '2020' },
      ],
    });
    expect(manualRes.status).toBe(200);

    // 2. Extraction-based save WITHOUT expectedResumeVersionId -> 400 VALIDATION_ERROR
    const missingVersion = await candAAgent.put('/api/profiles/candidate/me').send({
      resumeSuggestions: {
        skills: { operation: 'append', value: ['Docker'] },
      },
    });
    expect(missingVersion.status).toBe(400);
    expect(missingVersion.body.error.code).toBe('VALIDATION_ERROR');

    // 3. Summary does NOT allow "append" (Replace-only!)
    const badSummaryOp = await candAAgent.put('/api/profiles/candidate/me').send({
      expectedResumeVersionId: v1Id,
      resumeSuggestions: {
        summary: { operation: 'append', value: 'Should fail validation check.' },
      },
    });
    expect(badSummaryOp.status).toBe(400);

    // 4. Cross-candidate modification rejected (403 FORBIDDEN)
    const crossRes = await candBAgent.put(`/api/profiles/candidate/${candAUserId}`).send({
      expectedResumeVersionId: v1Id,
      resumeSuggestions: {
        skills: { operation: 'replace', value: ['Hacked'] },
      },
    });
    expect(crossRes.status).toBe(403);

    // 5. Selective Add-to-existing save with exact duplicate + new skill preserves unselected fields
    const appendSave = await candAAgent.put('/api/profiles/candidate/me').send({
      expectedResumeVersionId: v1Id,
      resumeSuggestions: {
        skills: { operation: 'append', value: [' typescript ', 'Node.js'] },
      },
    });
    expect(appendSave.status).toBe(200);
    expect(appendSave.body.data.changedFields).toEqual(['skills']);
    expect(appendSave.body.data.embeddingInvalidated).toBe(true);
    expect(appendSave.body.data.profile.skills).toEqual(['TypeScript', 'SQL', 'Node.js']);
    // Unselected fields remain intact
    expect(appendSave.body.data.profile.summary).toBe(
      'Original manual summary that stays untouched unless selected.',
    );
    expect(appendSave.body.data.profile.experience).toHaveLength(1);
    expect(appendSave.body.data.profile.education).toHaveLength(1);

    // 6. Repeated Add-to-existing with ONLY duplicates -> zero changes, embedding NOT invalidated!
    await db
      .update(candidateProfiles)
      .set({ embeddingHash: 'a'.repeat(64), embeddingStatus: 'ready' })
      .where(eq(candidateProfiles.userId, candAUserId));

    const noopSave = await candAAgent.put('/api/profiles/candidate/me').send({
      expectedResumeVersionId: v1Id,
      resumeSuggestions: {
        skills: { operation: 'append', value: ['TYPESCRIPT', 'node.js'] },
      },
    });
    expect(noopSave.status).toBe(200);
    expect(noopSave.body.data.changedFields).toEqual([]);
    expect(noopSave.body.data.embeddingInvalidated).toBe(false);

    const [afterNoop] = await db
      .select({
        embeddingHash: candidateProfiles.embeddingHash,
        embeddingStatus: candidateProfiles.embeddingStatus,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candAUserId));
    expect(afterNoop.embeddingHash).toBe('a'.repeat(64));
    expect(afterNoop.embeddingStatus).toBe('ready');

    // 7. Replace resume with v2 -> saving with stale v1Id returns 409 STALE_RESUME_VERSION, zero writes!
    const up2 = await candAAgent
      .post('/api/resumes/me')
      .attach('file', pdfV2, { filename: 'v2.pdf', contentType: 'application/pdf' });
    expect(up2.status).toBe(201);
    v2Id = up2.body.data.resume.id;

    const staleSave = await candAAgent.put('/api/profiles/candidate/me').send({
      expectedResumeVersionId: v1Id,
      resumeSuggestions: {
        summary: { operation: 'replace', value: 'Stale summary that must NOT be saved.' },
      },
    });
    expect(staleSave.status).toBe(409);
    expect(staleSave.body.error.code).toBe('STALE_RESUME_VERSION');

    const [afterStale] = await db
      .select({
        summary: candidateProfiles.summary,
        embeddingHash: candidateProfiles.embeddingHash,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candAUserId));
    expect(afterStale.summary).toBe(
      'Original manual summary that stays untouched unless selected.',
    );
    expect(afterStale.embeddingHash).toBe('a'.repeat(64));

    // 8. Saving with current v2Id succeeds
    const validV2Save = await candAAgent.put('/api/profiles/candidate/me').send({
      expectedResumeVersionId: v2Id,
      resumeSuggestions: {
        summary: { operation: 'replace', value: 'Approved updated summary from version two.' },
      },
    });
    expect(validV2Save.status).toBe(200);
    expect(validV2Save.body.data.profile.summary).toBe(
      'Approved updated summary from version two.',
    );
    expect(validV2Save.body.data.changedFields).toEqual(['summary']);
  }, 30000);
});
