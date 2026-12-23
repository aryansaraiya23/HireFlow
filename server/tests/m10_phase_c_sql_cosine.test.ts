import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, like, sql } from 'drizzle-orm';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { buildExactCosineSimilaritySql } from '../src/db/filters.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import {
  applications,
  candidateProfiles,
  companies,
  jobs,
  users,
} from '../src/db/schema.js';
import {
  EMBEDDING_DIMENSIONS,
  normalizeSqlCosineSimilarity,
  setEmbeddingProviderOverride,
  syncCandidateEmbedding,
  syncJobEmbedding,
  toPgVectorLiteral,
  type EmbeddingProvider,
} from '../src/services/embedding.service.js';
import { cosineSimilarity } from '../src/services/matching.service.js';

const TEST_JWT_SECRET =
  'm10_phase_c_test_secret_with_sufficient_entropy_1234567890abcdef1234567890abcdef';
const PASSWORD = 'StrongPassword123!';

function makeNormalizedVector(seedA: number, seedB = seedA + 1, wA = 0.8, wB = 0.6): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  vec[seedA % EMBEDDING_DIMENSIONS] = wA;
  vec[seedB % EMBEDDING_DIMENSIONS] = wB;
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  return norm === 0 ? vec : vec.map((v) => v / norm);
}

describe('M10 Phase C: P1 Candidate Freshness & P2 Exact SQL Cosine Similarity', () => {
  const app = createApp();
  const recAgent = request.agent(app);
  const candFreshAgent = request.agent(app);
  const candFallbackAgent = request.agent(app);

  let recId = '';
  let candFreshId = '';
  let candFallbackId = '';
  let companyId = '';
  let jobId = '';
  let originalJwtSecret: string | undefined;

  const jobVec = makeNormalizedVector(0, 1, 0.8, 0.6);
  const freshCandVec = makeNormalizedVector(0, 1, 0.6, 0.8); // cosine = 0.96
  const fallbackCandVec = makeNormalizedVector(10, 11, 1, 0); // orthogonal = 0

  const mockProvider: EmbeddingProvider = {
    modelName: 'gemini-embedding-001',
    dimensions: EMBEDDING_DIMENSIONS,
    async embedText(text: string, taskType) {
      if (taskType === 'RETRIEVAL_QUERY') return jobVec;
      if (/^title:/i.test(text)) return jobVec;
      if (/rust/i.test(text)) return fallbackCandVec;
      if (/postgresql/i.test(text) && /node/i.test(text)) return freshCandVec;
      return jobVec;
    },
  };

  beforeAll(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    setEmbeddingProviderOverride(mockProvider);

    const db = getDb();
    await db.delete(users).where(like(users.email, '%@hireflow-m10pc-test.local'));

    const recReg = await recAgent.post('/api/auth/recruiter/register').send({
      fullName: 'PhaseC Recruiter',
      email: 'rec@hireflow-m10pc-test.local',
      password: PASSWORD,
    });
    recId = recReg.body.data.user.id;
    await recAgent.put('/api/profiles/recruiter/me').send({
      fullName: 'PhaseC Recruiter',
      designation: 'Hiring Lead',
    });

    const compRes = await recAgent.post('/api/companies').send({
      name: `PhaseC Test Corp ${Date.now()}`,
      industry: 'Software Development',
      description: 'Isolated Phase C testing company.',
    });
    expect(compRes.status).toBe(201);
    companyId = compRes.body.data.company.id;

    const jobRes = await recAgent.post('/api/jobs').send({
      title: 'Backend TypeScript Engineer',
      description: 'Design scalable Node.js and PostgreSQL APIs.',
      location: 'Bengaluru',
      workMode: 'hybrid',
      employmentType: 'full_time',
      experienceMinYears: 1,
      experienceMaxYears: 5,
      skillsRequired: ['TypeScript', 'Node.js', 'PostgreSQL'],
    });
    expect(jobRes.status).toBe(201);
    jobId = jobRes.body.data.job.id;
    await recAgent.patch(`/api/jobs/${jobId}/publish`);

    const c1Reg = await candFreshAgent.post('/api/auth/candidate/register').send({
      fullName: 'Fresh Candidate',
      email: 'fresh@hireflow-m10pc-test.local',
      password: PASSWORD,
    });
    candFreshId = c1Reg.body.data.user.id;
    await candFreshAgent.post('/api/profiles/candidate/me').send({
      fullName: 'Fresh Candidate',
      location: 'Bengaluru',
      summary: 'Backend engineer building Node.js and PostgreSQL services.',
      skills: ['TypeScript', 'Node.js', 'PostgreSQL'],
      education: [],
      experience: [
        { company: 'Acme', title: 'Backend Engineer', startDate: '2022-01', endDate: '2025-01' },
      ],
    });
    await candFreshAgent.patch('/api/profiles/candidate/me/availability').send({
      availability: 'actively_looking',
      isDiscoverable: true,
      allowInvitations: true,
    });

    const c2Reg = await candFallbackAgent.post('/api/auth/candidate/register').send({
      fullName: 'Fallback Candidate',
      email: 'fallback@hireflow-m10pc-test.local',
      password: PASSWORD,
    });
    candFallbackId = c2Reg.body.data.user.id;
    await candFallbackAgent.post('/api/profiles/candidate/me').send({
      fullName: 'Fallback Candidate',
      location: 'Pune',
      summary: 'Systems engineer writing low-level Rust libraries.',
      skills: ['Rust'],
      education: [],
      experience: [],
    });
    await candFallbackAgent.patch('/api/profiles/candidate/me/availability').send({
      availability: 'actively_looking',
      isDiscoverable: true,
      allowInvitations: true,
    });

    // Apply both candidates to jobId
    await candFreshAgent.post('/api/applications').send({ jobId });
    await candFallbackAgent.post('/api/applications').send({ jobId });

    // Sync valid fresh embeddings (may return 'skipped' if background trigger already completed)
    expect(['ready', 'skipped']).toContain((await syncJobEmbedding(jobId, mockProvider)).status);
    expect(['ready', 'skipped']).toContain((await syncCandidateEmbedding(candFreshId, mockProvider)).status);
    expect(['ready', 'skipped']).toContain((await syncCandidateEmbedding(candFallbackId, mockProvider)).status);
  }, 30000);

  afterAll(async () => {
    setEmbeddingProviderOverride(null);
    try {
      const db = getDb();
      if (jobId) {
        await db.delete(applications).where(eq(applications.jobId, jobId));
        await db.delete(jobs).where(eq(jobs.id, jobId));
      }
      if (companyId) {
        await db.delete(companies).where(eq(companies.id, companyId));
      }
      const userIds = [recId, candFreshId, candFallbackId].filter(Boolean);
      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      process.env.JWT_SECRET = originalJwtSecret;
      await closeDatabase();
    }
  });

  it('normalizes SQL cosine similarity edge cases to match JS cosineSimilarity', () => {
    expect(normalizeSqlCosineSimilarity(null)).toBeNull();
    expect(normalizeSqlCosineSimilarity(undefined)).toBeNull();
    expect(normalizeSqlCosineSimilarity(Number.NaN)).toBe(0);
    expect(normalizeSqlCosineSimilarity(-0.4)).toBe(0);
    expect(normalizeSqlCosineSimilarity(1.0001)).toBe(1);
    expect(normalizeSqlCosineSimilarity(0.7325)).toBeCloseTo(0.7325, 6);
  });

  it('matches PostgreSQL exact cosine distance with JS cosineSimilarity within float32 precision', async () => {
    const db = getDb();
    const zeroVec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    const negVec = jobVec.map((v) => -v);
    const orthVec = makeNormalizedVector(25, 26, 1, 0);

    const pairs: Array<[string, number[], number[]]> = [
      ['identical', jobVec, jobVec],
      ['correlated_0.96', jobVec, freshCandVec],
      ['orthogonal', jobVec, orthVec],
      ['opposite', jobVec, negVec],
      ['zero_vector', jobVec, zeroVec],
    ];

    for (const [label, a, b] of pairs) {
      const jsSim = cosineSimilarity(a, b);
      const res = await db.execute(
        sql`SELECT (1 - (${toPgVectorLiteral(a)}::vector <=> ${toPgVectorLiteral(b)}::vector))::float8 AS sim`,
      );
      const sqlSim = normalizeSqlCosineSimilarity(res.rows[0].sim);
      expect(sqlSim, label).not.toBeNull();
      expect(Math.abs(jsSim - sqlSim!), label).toBeLessThan(1e-6);
    }

    // Verify SQL helper returns NULL for non-ready/wrong-model rows
    const mismatchRes = await db
      .select({
        sim: buildExactCosineSimilaritySql(
          candidateProfiles.embedding,
          candidateProfiles.embeddingStatus,
          candidateProfiles.embeddingModel,
          jobVec,
          'other-model-v99',
        ),
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candFreshId))
      .limit(1);
    expect(mismatchRes[0].sim).toBeNull();
  });

  it('computes exact hybrid SQL cosine scores and preserves ranking across /matches, /applications, and /candidates/search', async () => {
    const expectedCos = cosineSimilarity(jobVec, freshCandVec);

    const [matchesRes, appsRes, searchRes] = await Promise.all([
      recAgent.get(`/api/jobs/${jobId}/matches`),
      recAgent.get(`/api/jobs/${jobId}/applications?sortBy=matchScore&order=desc`),
      recAgent.get('/api/candidates/search?q=Node.js+PostgreSQL'),
    ]);

    expect(matchesRes.status).toBe(200);
    const matchFresh = matchesRes.body.data.matches.find((m: { userId: string }) => m.userId === candFreshId);
    const matchOrth = matchesRes.body.data.matches.find((m: { userId: string }) => m.userId === candFallbackId);
    expect(matchFresh.match.mode).toBe('hybrid');
    expect(Math.abs(matchFresh.match.rawCosineSimilarity - expectedCos)).toBeLessThan(1e-4);
    expect(matchesRes.body.data.matches[0].userId).toBe(candFreshId);
    expect(matchFresh.match.matchScore).toBeGreaterThan(matchOrth.match.matchScore);

    expect(appsRes.status).toBe(200);
    const appFresh = appsRes.body.data.applications.find((a: { candidateUserId: string }) => a.candidateUserId === candFreshId);
    expect(appFresh.match.mode).toBe('hybrid');
    expect(Math.abs(appFresh.match.rawCosineSimilarity - expectedCos)).toBeLessThan(1e-4);
    expect(appsRes.body.data.applications[0].candidateUserId).toBe(candFreshId);

    expect(searchRes.status).toBe(200);
    const searchFresh = searchRes.body.data.candidates.find((c: { userId: string }) => c.userId === candFreshId);
    expect(searchFresh.match.mode).toBe('hybrid');
    expect(Math.abs(searchFresh.match.rawCosineSimilarity - expectedCos)).toBeLessThan(1e-4);
  });

  it('P1: refuses stale, pending, failed, missing, and wrong-model candidate embeddings on both /matches and /applications', async () => {
    const db = getDb();
    const cases: Array<{
      name: string;
      patch: Partial<typeof candidateProfiles.$inferInsert>;
    }> = [
      {
        name: 'stale_ready_hash',
        patch: {
          embedding: freshCandVec,
          embeddingHash: 'stale_outdated_hash_value',
          embeddingModel: 'gemini-embedding-001',
          embeddingStatus: 'ready',
        },
      },
      {
        name: 'pending',
        patch: {
          embedding: null,
          embeddingHash: null,
          embeddingModel: null,
          embeddingStatus: 'pending',
        },
      },
      {
        name: 'failed',
        patch: {
          embedding: null,
          embeddingHash: null,
          embeddingModel: null,
          embeddingStatus: 'failed',
        },
      },
      {
        name: 'missing_vector_ready_status',
        patch: {
          embedding: null,
          embeddingStatus: 'ready',
          embeddingModel: 'gemini-embedding-001',
        },
      },
      {
        name: 'wrong_model',
        patch: {
          embedding: freshCandVec,
          embeddingModel: 'incompatible-other-model',
          embeddingStatus: 'ready',
        },
      },
    ];

    for (const tc of cases) {
      await db
        .update(candidateProfiles)
        .set(tc.patch)
        .where(eq(candidateProfiles.userId, candFallbackId));

      const [matchesRes, appsRes] = await Promise.all([
        recAgent.get(`/api/jobs/${jobId}/matches`),
        recAgent.get(`/api/jobs/${jobId}/applications?sortBy=matchScore&order=desc`),
      ]);

      expect(matchesRes.status, tc.name).toBe(200);
      const mRow = matchesRes.body.data.matches.find((m: { userId: string }) => m.userId === candFallbackId);
      expect(mRow.match.mode, `matches:${tc.name}`).toBe('deterministic');
      expect(mRow.match.semanticScore, `matches:${tc.name}`).toBeNull();
      expect(mRow.match.rawCosineSimilarity, `matches:${tc.name}`).toBeNull();

      expect(appsRes.status, tc.name).toBe(200);
      const aRow = appsRes.body.data.applications.find((a: { candidateUserId: string }) => a.candidateUserId === candFallbackId);
      expect(aRow.match.mode, `apps:${tc.name}`).toBe('deterministic');
      expect(aRow.match.semanticScore, `apps:${tc.name}`).toBeNull();
      expect(aRow.match.rawCosineSimilarity, `apps:${tc.name}`).toBeNull();
    }

    // Restore valid fresh embedding on candFallbackId and confirm hybrid resumes cleanly
    await db
      .update(candidateProfiles)
      .set({ embeddingHash: null, embeddingStatus: 'pending' })
      .where(eq(candidateProfiles.userId, candFallbackId));
    expect((await syncCandidateEmbedding(candFallbackId, mockProvider)).status).toBe('ready');

    const [restoredMatches, restoredApps] = await Promise.all([
      recAgent.get(`/api/jobs/${jobId}/matches`),
      recAgent.get(`/api/jobs/${jobId}/applications`),
    ]);
    expect(
      restoredMatches.body.data.matches.find((m: { userId: string }) => m.userId === candFallbackId).match.mode,
    ).toBe('hybrid');
    expect(
      restoredApps.body.data.applications.find((a: { candidateUserId: string }) => a.candidateUserId === candFallbackId).match.mode,
    ).toBe('hybrid');
  }, 30000);
});
