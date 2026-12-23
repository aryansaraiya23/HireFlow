import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { applications, candidateProfiles, companies, jobs, users } from '../src/db/schema.js';
import {
  buildCandidateCanonicalText,
  buildJobCanonicalText,
  EMBEDDING_DIMENSIONS,
  setEmbeddingProviderOverride,
  syncCandidateEmbedding,
  syncJobEmbedding,
  type EmbeddingProvider,
} from '../src/services/embedding.service.js';
import { scoreCandidateForJob, scoreCandidateForQuery } from '../src/services/matching.service.js';

const TEST_JWT_SECRET =
  'm10_phase2_test_secret_with_sufficient_entropy_1234567890abcdef1234567890abcdef';
const PASSWORD = 'StrongPassword123!';

function makeNormalizedVector(seed: number): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  vec[seed % EMBEDDING_DIMENSIONS] = 0.8;
  vec[(seed + 1) % EMBEDDING_DIMENSIONS] = 0.6;
  return vec;
}

describe('M10 Phase 2: Embedding Service, Availability APIs & Shared Matching Engine', () => {
  const app = createApp();
  const candAgent = request.agent(app);
  const recAgent = request.agent(app);

  let candUserId = '';
  let companyId = '';
  let jobId = '';
  let originalJwtSecret: string | undefined;

  beforeAll(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    // Isolate M10 Phase 2 tests from live Gemini env calls during profile/job mutations
    setEmbeddingProviderOverride('disabled');

    const db = getDb();
    await db.delete(users).where(like(users.email, '%@hireflow-m10p2-test.local'));

    const cRes = await candAgent.post('/api/auth/candidate/register').send({
      fullName: 'Aryan Privacy Candidate',
      email: 'cand@hireflow-m10p2-test.local',
      password: PASSWORD,
    });
    candUserId = cRes.body.data.user.id;

    await recAgent.post('/api/auth/recruiter/register').send({
      fullName: 'M10 Recruiter',
      email: 'rec@hireflow-m10p2-test.local',
      password: PASSWORD,
    });

    const compRes = await recAgent.post('/api/companies').send({
      name: `M10 Phase2 Corp ${Date.now()}`,
      industry: 'Cloud Infrastructure',
      description: 'Testing embeddings and matching.',
    });
    expect(compRes.status).toBe(201);
    companyId = compRes.body.data.company.id;

    const jRes = await recAgent.post('/api/jobs').send({
      title: 'Senior TypeScript Backend Engineer',
      description: 'Design resilient Node.js and PostgreSQL services.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'full_time',
      experienceMinYears: 2,
      experienceMaxYears: 6,
      skillsRequired: ['TypeScript', 'PostgreSQL', 'Node.js'],
    });
    jobId = jRes.body.data.job.id;
    await recAgent.patch(`/api/jobs/${jobId}/publish`);
  }, 25000);

  afterAll(async () => {
    setEmbeddingProviderOverride(null);
    try {
      const db = getDb();
      if (companyId) {
        const compJobs = await db
          .select({ id: jobs.id })
          .from(jobs)
          .where(eq(jobs.companyId, companyId));
        const jobIds = compJobs.map((j) => j.id);
        if (jobIds.length > 0) {
          await db.delete(applications).where(inArray(applications.jobId, jobIds));
          await db.delete(jobs).where(inArray(jobs.id, jobIds));
        }
        await db.delete(companies).where(eq(companies.id, companyId));
      }
      await db.delete(users).where(like(users.email, '%@hireflow-m10p2-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('builds PII-free canonical candidate text extensible for M11 resume highlights', () => {
    const text = buildCandidateCanonicalText({
      location: 'Bengaluru',
      summary: 'Backend engineer specializing in distributed PostgreSQL.',
      skills: ['PostgreSQL', 'TypeScript'],
      experience: [
        {
          company: 'Acme',
          title: 'Software Engineer',
          startDate: '2021-01',
          endDate: '2024-01',
          description: 'Built APIs.',
        },
      ],
      education: [
        {
          institution: 'IIT',
          degree: 'B.Tech',
          fieldOfStudy: 'CS',
          startYear: '2017',
          endYear: '2021',
        },
      ],
      resumeHighlights: {
        projects: ['Distributed Task Queue'],
        achievements: ['Reduced p99 latency by 40%'],
      },
    });

    expect(text).toContain('Skills: PostgreSQL, TypeScript');
    expect(text).toContain('Projects: Distributed Task Queue');
    expect(text).toContain('Achievements: Reduced p99 latency by 40%');
    expect(text).toContain('Experience: Software Engineer: Built APIs.');
    expect(text).not.toContain('Location:');
    expect(text).not.toContain('Bengaluru');
    expect(text).not.toContain('Acme');
    expect(text).not.toContain('Aryan Privacy Candidate');
    expect(text).not.toContain('hireflow-m10p2-test.local');

    const jobText = buildJobCanonicalText({
      title: 'Staff Systems Engineer',
      companyName: 'Acme Corp',
      industry: 'Cloud Infrastructure',
      location: 'San Francisco, USA',
      workMode: 'hybrid',
      employmentType: 'full_time',
      experienceMinYears: 5,
      experienceMaxYears: 9,
      skillsRequired: ['Go', 'PostgreSQL'],
      description: 'Design resilient distributed backend services.',
    });
    expect(jobText).toContain('Title: Staff Systems Engineer');
    expect(jobText).toContain('Required Skills: Go, PostgreSQL');
    expect(jobText).toContain('Description: Design resilient distributed backend services.');
    expect(jobText).not.toContain('Company:');
    expect(jobText).not.toContain('Acme Corp');
    expect(jobText).not.toContain('Industry:');
    expect(jobText).not.toContain('Cloud Infrastructure');
    expect(jobText).not.toContain('Location');
    expect(jobText).not.toContain('San Francisco');
    expect(jobText).not.toContain('hybrid');
    expect(jobText).not.toContain('full_time');
    expect(jobText).not.toContain('Role Details:');
  });

  it('enforces privacy-safe defaults, independent availability/privacy updates, and allows applying without opt-in', async () => {
    // Create candidate profile without specifying availability/privacy flags
    const createProf = await candAgent.post('/api/profiles/candidate/me').send({
      fullName: 'Aryan Privacy Candidate',
      phone: '+91 9876543210',
      location: 'Bengaluru',
      summary: 'Full-stack TypeScript and PostgreSQL developer.',
      skills: ['TypeScript', 'PostgreSQL', 'React'],
      education: [],
      experience: [
        {
          company: 'Acme Tech',
          title: 'Backend Engineer',
          startDate: '2021-01',
          endDate: '2024-06',
        },
      ],
    });
    expect(createProf.status).toBe(201);
    expect(createProf.body.data.profile.availability).toBe('not_looking');
    expect(createProf.body.data.profile.isDiscoverable).toBe(false);
    expect(createProf.body.data.profile.allowInvitations).toBe(false);

    // Candidate can still apply for open jobs even with not_looking & isDiscoverable=false
    const applyRes = await candAgent.post('/api/applications').send({ jobId });
    expect(applyRes.status).toBe(201);

    // Recruiter cannot call candidate availability endpoints
    const recAvail = await recAgent.get('/api/profiles/candidate/me/availability');
    expect(recAvail.status).toBe(403);

    const initialAvail = await candAgent.get('/api/profiles/candidate/me/availability');
    expect(initialAvail.status).toBe(200);
    const initialTs = initialAvail.body.data.availabilityUpdatedAt as string;

    // Updating only isDiscoverable does NOT change availabilityUpdatedAt
    const toggleDiscover = await candAgent
      .patch('/api/profiles/candidate/me/availability')
      .send({ isDiscoverable: true });
    expect(toggleDiscover.status).toBe(200);
    expect(toggleDiscover.body.data.isDiscoverable).toBe(true);
    expect(toggleDiscover.body.data.allowInvitations).toBe(false);
    expect(toggleDiscover.body.data.availabilityUpdatedAt).toBe(initialTs);

    // Changing availability DOES update availabilityUpdatedAt
    await new Promise((r) => setTimeout(r, 15));
    const changeAvail = await candAgent
      .patch('/api/profiles/candidate/me/availability')
      .send({ availability: 'actively_looking', allowInvitations: true });
    expect(changeAvail.status).toBe(200);
    expect(changeAvail.body.data.availability).toBe('actively_looking');
    expect(changeAvail.body.data.allowInvitations).toBe(true);
    expect(changeAvail.body.data.availabilityUpdatedAt).not.toBe(initialTs);

    // Empty PATCH fails validation
    const emptyPatch = await candAgent.patch('/api/profiles/candidate/me/availability').send({});
    expect(emptyPatch.status).toBe(400);
  }, 15000);

  it('generates embeddings, skips unchanged hashes, and handles provider failures gracefully', async () => {
    let embedCalls = 0;
    const mockProvider: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        embedCalls++;
        return makeNormalizedVector(0);
      },
    };

    const res1 = await syncCandidateEmbedding(candUserId, mockProvider);
    expect(res1.status).toBe('ready');
    expect(embedCalls).toBe(1);

    // Second sync with unchanged semantic fields skips API call
    const res2 = await syncCandidateEmbedding(candUserId, mockProvider);
    expect(res2.status).toBe('skipped');
    expect(res2.reason).toBe('HASH_UNCHANGED');
    expect(embedCalls).toBe(1);

    // Updating only phone does NOT change semantic hash -> still skipped
    await candAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Aryan Privacy Candidate',
      phone: '+91 9999999999',
      location: 'Bengaluru',
      summary: 'Full-stack TypeScript and PostgreSQL developer.',
      skills: ['React', 'TypeScript', 'PostgreSQL'],
      education: [],
      experience: [
        {
          company: 'Acme Tech',
          title: 'Backend Engineer',
          startDate: '2021-01',
          endDate: '2024-06',
        },
      ],
    });
    const res3 = await syncCandidateEmbedding(candUserId, mockProvider);
    expect(res3.status).toBe('skipped');
    expect(embedCalls).toBe(1);

    // Job embedding generation + failure handling
    const jobRes1 = await syncJobEmbedding(jobId, mockProvider);
    expect(jobRes1.status).toBe('ready');
    expect(embedCalls).toBe(2);

    // Failing provider records failed status AND clears any stale embedding without throwing
    const failingProvider: EmbeddingProvider = {
      modelName: 'broken-model',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        throw new Error('429 Rate limit exceeded');
      },
    };
    const db = getDb();
    await db
      .update(candidateProfiles)
      .set({ embeddingHash: 'stale-hash' })
      .where(eq(candidateProfiles.userId, candUserId));

    const failRes = await syncCandidateEmbedding(candUserId, failingProvider);
    expect(failRes.status).toBe('failed');

    const [profAfterFail] = await db
      .select({
        embeddingStatus: candidateProfiles.embeddingStatus,
        embedding: candidateProfiles.embedding,
        embeddingHash: candidateProfiles.embeddingHash,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUserId))
      .limit(1);
    expect(profAfterFail?.embeddingStatus).toBe('failed');
    expect(profAfterFail?.embedding).toBeNull();
    expect(profAfterFail?.embeddingHash).toBeNull();

    // Re-generate valid embedding, then change semantic content via PUT -> stale embedding is cleared immediately
    await syncCandidateEmbedding(candUserId, mockProvider);
    await candAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Aryan Privacy Candidate',
      phone: '+91 9999999999',
      location: 'Bengaluru',
      summary: 'Distributed systems Rust and Go engineer.',
      skills: ['Rust', 'Go', 'PostgreSQL'],
      education: [],
      experience: [],
    });
    const [profAfterEdit] = await db
      .select({
        embeddingStatus: candidateProfiles.embeddingStatus,
        embedding: candidateProfiles.embedding,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUserId))
      .limit(1);
    expect(profAfterEdit?.embeddingStatus).toBe('pending');
    expect(profAfterEdit?.embedding).toBeNull();

    // Missing provider returns unavailable cleanly
    const unavailRes = await syncCandidateEmbedding(candUserId, null);
    expect(unavailRes.status).toBe('unavailable');
  }, 30000);

  it('computes hybrid and deterministic fallback match scores with evidence, unaffected by availability', () => {
    const job = {
      title: 'Senior TypeScript Backend Engineer',
      description: 'Design resilient Node.js and PostgreSQL services.',
      skillsRequired: ['TypeScript', 'PostgreSQL', 'Node.js'],
      workMode: 'remote',
      employmentType: 'full_time',
      location: 'Remote',
      experienceMinYears: 2,
      experienceMaxYears: 6,
      embedding: makeNormalizedVector(0),
    };

    const candidate = {
      location: 'Bengaluru',
      summary: 'Backend engineer building TypeScript and PostgreSQL APIs.',
      skills: ['TypeScript', 'PostgreSQL'],
      experience: [
        {
          company: 'Acme',
          title: 'Backend Engineer',
          startDate: '2021-01',
          endDate: '2024-06',
        },
      ],
      education: [],
      embedding: makeNormalizedVector(0),
    };

    const hybrid = scoreCandidateForJob(job, candidate);
    expect(hybrid.mode).toBe('hybrid');
    expect(hybrid.semanticScore).toBe(100);
    expect(hybrid.skillScore).toBe(67);
    expect(hybrid.experienceScore).toBe(100);
    expect(hybrid.matchScore).toBe(Math.round(100 * 0.55 + 67 * 0.35 + 100 * 0.1));
    expect(hybrid.matchedSkills).toEqual(['TypeScript', 'PostgreSQL']);
    expect(hybrid.missingSkills).toEqual(['Node.js']);
    expect(hybrid.experienceFit.status).toBe('strong_fit');
    expect(hybrid.evidence.length).toBeGreaterThan(0);

    // Deterministic fallback when embeddings are missing, non-ready, or model-incompatible
    const fallback = scoreCandidateForJob(
      { ...job, embedding: null },
      { ...candidate, embedding: null },
    );
    expect(fallback.mode).toBe('deterministic');
    expect(fallback.semanticScore).toBeNull();
    expect(fallback.matchedSkills).toEqual(['TypeScript', 'PostgreSQL']);
    expect(fallback.missingSkills).toEqual(['Node.js']);

    const nonReady = scoreCandidateForJob(
      { ...job, embeddingStatus: 'ready', embeddingModel: 'gemini-embedding-001' },
      { ...candidate, embeddingStatus: 'failed', embeddingModel: 'gemini-embedding-001' },
    );
    expect(nonReady.mode).toBe('deterministic');
    expect(nonReady.semanticScore).toBeNull();

    const modelMismatch = scoreCandidateForJob(
      { ...job, embeddingStatus: 'ready', embeddingModel: 'gemini-embedding-001' },
      { ...candidate, embeddingStatus: 'ready', embeddingModel: 'other-model-v1' },
    );
    expect(modelMismatch.mode).toBe('deterministic');
    expect(modelMismatch.semanticScore).toBeNull();

    // Empty candidate profile & missing skills handled without NaN
    const emptyCand = scoreCandidateForJob(
      { ...job, skillsRequired: [] },
      { location: '', summary: '', skills: [], experience: [], education: [] },
    );
    expect(Number.isFinite(emptyCand.matchScore)).toBe(true);
    expect(emptyCand.skillScore).toBe(100);
    expect(emptyCand.experienceFit.status).toBe('unspecified');

    // Query scoring works cleanly
    const queryResult = scoreCandidateForQuery('TypeScript PostgreSQL', candidate, [
      'TypeScript',
      'PostgreSQL',
    ]);
    expect(queryResult.mode).toBe('deterministic');
    expect(queryResult.skillScore).toBe(100);
  });

  it('prevents older concurrent embedding generation (A) from overwriting newer generation (B) for both candidates and jobs', async () => {
    const db = getDb();

    // Deferred gate for generation A
    let releaseCandA!: () => void;
    const candAGate = new Promise<void>((resolve) => {
      releaseCandA = resolve;
    });
    let candAStarted!: () => void;
    const candAStartedPromise = new Promise<void>((resolve) => {
      candAStarted = resolve;
    });

    const vecA = makeNormalizedVector(10);
    const vecB = makeNormalizedVector(20);

    const slowProviderA: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        candAStarted();
        await candAGate;
        return vecA;
      },
    };
    const fastProviderB: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        return vecB;
      },
    };

    // 1. Start generation A on current profile
    const syncAPromise = syncCandidateEmbedding(candUserId, slowProviderA);
    await candAStartedPromise;

    // 2. Immediately update profile (version B) and complete generation B before A finishes
    await candAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Aryan Privacy Candidate',
      location: 'Bengaluru',
      summary: 'Updated generation B summary for distributed Kubernetes.',
      skills: ['Kubernetes', 'Go'],
      education: [],
      experience: [],
    });

    const syncBResult = await syncCandidateEmbedding(candUserId, fastProviderB);
    expect(syncBResult.status).toBe('ready');

    const [afterB] = await db
      .select({
        embedding: candidateProfiles.embedding,
        embeddingHash: candidateProfiles.embeddingHash,
        embeddingStatus: candidateProfiles.embeddingStatus,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUserId))
      .limit(1);
    expect(afterB?.embeddingStatus).toBe('ready');
    const hashB = afterB?.embeddingHash;

    // 3. Release generation A -> must be rejected as STALE_CONTENT and never overwrite B
    releaseCandA();
    const syncAResult = await syncAPromise;
    expect(syncAResult.status).toBe('skipped');
    expect(syncAResult.reason).toBe('STALE_CONTENT');

    const [afterA] = await db
      .select({
        embedding: candidateProfiles.embedding,
        embeddingHash: candidateProfiles.embeddingHash,
        embeddingStatus: candidateProfiles.embeddingStatus,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUserId))
      .limit(1);
    expect(afterA?.embeddingStatus).toBe('ready');
    expect(afterA?.embeddingHash).toBe(hashB);
    expect(afterA?.embedding?.[20]).toBeCloseTo(0.8, 4);
    expect(afterA?.embedding?.[10]).toBeCloseTo(0, 4);

    // Same out-of-order race protection for job embeddings
    let releaseJobA!: () => void;
    const jobAGate = new Promise<void>((resolve) => {
      releaseJobA = resolve;
    });
    let jobAStarted!: () => void;
    const jobAStartedPromise = new Promise<void>((resolve) => {
      jobAStarted = resolve;
    });

    const slowJobProviderA: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        jobAStarted();
        await jobAGate;
        return vecA;
      },
    };

    // Reset job hash to ensure A runs
    await db.update(jobs).set({ embeddingHash: null }).where(eq(jobs.id, jobId));
    const jobSyncAPromise = syncJobEmbedding(jobId, slowJobProviderA);
    await jobAStartedPromise;

    await recAgent.put(`/api/jobs/${jobId}`).send({
      title: 'Principal Kubernetes Architect',
      description: 'Updated job B description for cloud-native orchestration.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'full_time',
      experienceMinYears: 5,
      experienceMaxYears: 10,
      totalVacancies: 1,
      skillsRequired: ['Kubernetes', 'Go'],
    });

    const jobSyncBResult = await syncJobEmbedding(jobId, fastProviderB);
    expect(jobSyncBResult.status).toBe('ready');

    const [jobAfterB] = await db
      .select({ embeddingHash: jobs.embeddingHash })
      .from(jobs)
      .where(eq(jobs.id, jobId))
      .limit(1);

    releaseJobA();
    const jobSyncAResult = await jobSyncAPromise;
    expect(jobSyncAResult.status).toBe('skipped');
    expect(jobSyncAResult.reason).toBe('STALE_CONTENT');

    const [jobAfterA] = await db
      .select({
        embedding: jobs.embedding,
        embeddingHash: jobs.embeddingHash,
        embeddingStatus: jobs.embeddingStatus,
      })
      .from(jobs)
      .where(eq(jobs.id, jobId))
      .limit(1);
    expect(jobAfterA?.embeddingStatus).toBe('ready');
    expect(jobAfterA?.embeddingHash).toBe(jobAfterB?.embeddingHash);
    expect(jobAfterA?.embedding?.[20]).toBeCloseTo(0.8, 4);
    expect(jobAfterA?.embedding?.[10]).toBeCloseTo(0, 4);
  }, 30000);

  it('prevents failed older concurrent embedding generation (A) from marking newer generation (B) as failed for both candidates and jobs', async () => {
    const db = getDb();

    // --- Candidate stale failure race ---
    let releaseCandA!: () => void;
    const candAGate = new Promise<void>((resolve) => {
      releaseCandA = resolve;
    });
    let candAStarted!: () => void;
    const candAStartedPromise = new Promise<void>((resolve) => {
      candAStarted = resolve;
    });

    const vecB = makeNormalizedVector(33);
    const slowFailingCandProviderA: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        candAStarted();
        await candAGate;
        throw new Error('Stale generation A transient failure');
      },
    };
    const fastProviderB: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        return vecB;
      },
    };

    // Force A to run on current content
    await db
      .update(candidateProfiles)
      .set({ embeddingHash: null })
      .where(eq(candidateProfiles.userId, candUserId));
    const candSyncAPromise = syncCandidateEmbedding(candUserId, slowFailingCandProviderA);
    await candAStartedPromise;

    await candAgent.put('/api/profiles/candidate/me').send({
      fullName: 'Aryan Privacy Candidate',
      location: 'Bengaluru',
      summary: 'Newer generation B profile for distributed Rust services.',
      skills: ['Rust', 'Tokio', 'PostgreSQL'],
      education: [],
      experience: [],
    });

    const candSyncBResult = await syncCandidateEmbedding(candUserId, fastProviderB);
    expect(candSyncBResult.status).toBe('ready');

    const [candAfterB] = await db
      .select({ embeddingHash: candidateProfiles.embeddingHash })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUserId))
      .limit(1);

    releaseCandA();
    const candSyncAResult = await candSyncAPromise;
    expect(candSyncAResult.status).toBe('failed');

    const [candAfterFailA] = await db
      .select({
        embedding: candidateProfiles.embedding,
        embeddingHash: candidateProfiles.embeddingHash,
        embeddingStatus: candidateProfiles.embeddingStatus,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUserId))
      .limit(1);
    expect(candAfterFailA?.embeddingStatus).toBe('ready');
    expect(candAfterFailA?.embeddingHash).toBe(candAfterB?.embeddingHash);
    expect(candAfterFailA?.embedding?.[33]).toBeCloseTo(0.8, 4);

    // --- Job stale failure race ---
    let releaseJobA!: () => void;
    const jobAGate = new Promise<void>((resolve) => {
      releaseJobA = resolve;
    });
    let jobAStarted!: () => void;
    const jobAStartedPromise = new Promise<void>((resolve) => {
      jobAStarted = resolve;
    });

    const slowFailingJobProviderA: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText() {
        jobAStarted();
        await jobAGate;
        throw new Error('Stale job generation A transient failure');
      },
    };

    await db.update(jobs).set({ embeddingHash: null }).where(eq(jobs.id, jobId));
    const jobSyncAPromise = syncJobEmbedding(jobId, slowFailingJobProviderA);
    await jobAStartedPromise;

    await recAgent.put(`/api/jobs/${jobId}`).send({
      title: 'Principal Rust Platform Engineer',
      description: 'Newer generation B job for low-latency Rust networking.',
      location: 'Remote',
      workMode: 'remote',
      employmentType: 'full_time',
      experienceMinYears: 5,
      experienceMaxYears: 10,
      totalVacancies: 1,
      skillsRequired: ['Rust', 'Tokio'],
    });

    const jobSyncBResult = await syncJobEmbedding(jobId, fastProviderB);
    expect(jobSyncBResult.status).toBe('ready');

    const [jobAfterB] = await db
      .select({ embeddingHash: jobs.embeddingHash })
      .from(jobs)
      .where(eq(jobs.id, jobId))
      .limit(1);

    releaseJobA();
    const jobSyncAResult = await jobSyncAPromise;
    expect(jobSyncAResult.status).toBe('failed');

    const [jobAfterFailA] = await db
      .select({
        embedding: jobs.embedding,
        embeddingHash: jobs.embeddingHash,
        embeddingStatus: jobs.embeddingStatus,
      })
      .from(jobs)
      .where(eq(jobs.id, jobId))
      .limit(1);
    expect(jobAfterFailA?.embeddingStatus).toBe('ready');
    expect(jobAfterFailA?.embeddingHash).toBe(jobAfterB?.embeddingHash);
    expect(jobAfterFailA?.embedding?.[33]).toBeCloseTo(0.8, 4);
  }, 30000);
});
