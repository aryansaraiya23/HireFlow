import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { io as ioClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { applications, companies, jobInvitations, jobs, users } from '../src/db/schema.js';
import {
  EMBEDDING_DIMENSIONS,
  getActiveEmbeddingProvider,
  invalidateStaleJobEmbedding,
  setEmbeddingProviderOverride,
  syncCandidateEmbedding,
  syncJobEmbedding,
  triggerJobEmbeddingSync,
  type EmbeddingProvider,
} from '../src/services/embedding.service.js';
import { scoreCandidateForJob, scoreJobForQuery } from '../src/services/matching.service.js';
import { closeSocketServer, initSocketServer } from '../src/socket.js';

const TEST_JWT_SECRET =
  'm10_phase3_test_secret_with_sufficient_entropy_1234567890abcdef1234567890abcdef';
const PASSWORD = 'StrongPassword123!';

function makeNormalizedVector(seed: number): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  vec[seed % EMBEDDING_DIMENSIONS] = 0.8;
  vec[(seed + 1) % EMBEDDING_DIMENSIONS] = 0.6;
  return vec;
}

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

describe('M10 Phase 3: Semantic Search, Candidate Discovery & Job Invitations', () => {
  const app = createApp();
  let httpServer: http.Server;
  let baseUrl = '';

  const candActiveAgent = request.agent(app);
  const candOpenNoInviteAgent = request.agent(app);
  const candHiddenAgent = request.agent(app);
  const candNotLookingAgent = request.agent(app);

  const recAgent = request.agent(app);
  const pendingRecAgent = request.agent(app);
  const otherRecAgent = request.agent(app);

  let candActiveId = '';
  let candOpenNoInviteId = '';
  let candHiddenId = '';
  let candNotLookingId = '';
  let companyId = '';
  let otherCompanyId = '';
  let openJobId = '';
  let openJob2Id = '';
  let openJob3Id = '';
  let draftJobId = '';

  let originalJwtSecret: string | undefined;

  const mockProvider: EmbeddingProvider = {
    modelName: 'gemini-embedding-001',
    dimensions: EMBEDDING_DIMENSIONS,
    async embedText(text) {
      if (/rust|systems/i.test(text)) return makeNormalizedVector(10);
      return makeNormalizedVector(0);
    },
  };

  beforeAll(async () => {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    setEmbeddingProviderOverride(mockProvider);

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const db = getDb();
    await db.delete(users).where(like(users.email, '%@hireflow-m10p3-test.local'));

    // Register 4 candidates + 3 recruiters in parallel
    const [cActive, cNoInv, cHidden, cNotLooking] = await Promise.all([
      candActiveAgent.post('/api/auth/candidate/register').send({
        fullName: 'Active Discoverable Candidate',
        email: 'cand-active@hireflow-m10p3-test.local',
        password: PASSWORD,
      }),
      candOpenNoInviteAgent.post('/api/auth/candidate/register').send({
        fullName: 'Open No-Invite Candidate',
        email: 'cand-noinv@hireflow-m10p3-test.local',
        password: PASSWORD,
      }),
      candHiddenAgent.post('/api/auth/candidate/register').send({
        fullName: 'Hidden Candidate',
        email: 'cand-hidden@hireflow-m10p3-test.local',
        password: PASSWORD,
      }),
      candNotLookingAgent.post('/api/auth/candidate/register').send({
        fullName: 'Not Looking Candidate',
        email: 'cand-notlooking@hireflow-m10p3-test.local',
        password: PASSWORD,
      }),
      recAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Main Recruiter',
        email: 'rec@hireflow-m10p3-test.local',
        password: PASSWORD,
      }),
      pendingRecAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Pending Recruiter',
        email: 'pending@hireflow-m10p3-test.local',
        password: PASSWORD,
      }),
      otherRecAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Other Recruiter',
        email: 'other@hireflow-m10p3-test.local',
        password: PASSWORD,
      }),
    ]);

    candActiveId = cActive.body.data.user.id;
    candOpenNoInviteId = cNoInv.body.data.user.id;
    candHiddenId = cHidden.body.data.user.id;
    candNotLookingId = cNotLooking.body.data.user.id;

    // Companies
    const runId = Date.now();
    companyId = (
      await recAgent.post('/api/companies').send({
        name: `M10P3 Corp ${runId}`,
        industry: 'Developer Tools',
        description: 'Testing M10 Phase 3.',
      })
    ).body.data.company.id;
    await pendingRecAgent.post(`/api/companies/${companyId}/join`);

    otherCompanyId = (
      await otherRecAgent.post('/api/companies').send({
        name: `M10P3 Rival ${runId}`,
        industry: 'Fintech',
        description: 'Rival company.',
      })
    ).body.data.company.id;

    // Candidate profiles with distinct availability & privacy flags
    await candActiveAgent.post('/api/profiles/candidate/me').send({
      fullName: 'Active Discoverable Candidate',
      phone: '+91 9876500001',
      location: 'Bengaluru',
      summary: 'Senior TypeScript and PostgreSQL backend engineer.',
      skills: ['TypeScript', 'PostgreSQL', 'Node.js'],
      experience: [
        { company: 'Acme', title: 'Backend Engineer', startDate: '2020-01', endDate: '2024-06' },
      ],
      education: [],
      availability: 'actively_looking',
      isDiscoverable: true,
      allowInvitations: true,
    });

    await candOpenNoInviteAgent.post('/api/profiles/candidate/me').send({
      fullName: 'Open No-Invite Candidate',
      phone: '+91 9876500002',
      location: 'Remote',
      summary: 'Rust systems engineer building storage engines.',
      skills: ['Rust', 'PostgreSQL'],
      experience: [
        { company: 'Systems Co', title: 'Systems Engineer', startDate: '2019-01', endDate: '2024-01' },
      ],
      education: [],
      availability: 'open_to_opportunities',
      isDiscoverable: true,
      allowInvitations: false,
    });

    await candHiddenAgent.post('/api/profiles/candidate/me').send({
      fullName: 'Hidden Candidate',
      location: 'Mumbai',
      summary: 'TypeScript engineer keeping profile private.',
      skills: ['TypeScript', 'PostgreSQL'],
      experience: [],
      education: [],
      availability: 'actively_looking',
      isDiscoverable: false,
      allowInvitations: true,
    });

    await candNotLookingAgent.post('/api/profiles/candidate/me').send({
      fullName: 'Not Looking Candidate',
      location: 'Delhi',
      summary: 'TypeScript engineer not currently looking.',
      skills: ['TypeScript', 'PostgreSQL'],
      experience: [],
      education: [],
      availability: 'not_looking',
      isDiscoverable: true,
      allowInvitations: true,
    });

    // Jobs
    openJobId = (
      await recAgent.post('/api/jobs').send({
        title: 'Senior TypeScript Backend Engineer',
        description: 'Build distributed TypeScript and PostgreSQL APIs.',
        location: 'Bengaluru',
        workMode: 'hybrid',
        employmentType: 'full_time',
        experienceMinYears: 2,
        experienceMaxYears: 7,
        skillsRequired: ['TypeScript', 'PostgreSQL', 'Node.js'],
      })
    ).body.data.job.id;
    await recAgent.patch(`/api/jobs/${openJobId}/publish`);

    openJob2Id = (
      await recAgent.post('/api/jobs').send({
        title: 'Rust Systems Engineer',
        description: 'Build low-latency Rust systems services.',
        location: 'Remote',
        workMode: 'remote',
        employmentType: 'full_time',
        experienceMinYears: 2,
        skillsRequired: ['Rust'],
      })
    ).body.data.job.id;
    await recAgent.patch(`/api/jobs/${openJob2Id}/publish`);

    openJob3Id = (
      await recAgent.post('/api/jobs').send({
        title: 'Expired Invite Role',
        description: 'Role used to test invitation expiry and cooldown.',
        location: 'Remote',
        workMode: 'remote',
        employmentType: 'full_time',
        experienceMinYears: 1,
        skillsRequired: ['TypeScript'],
      })
    ).body.data.job.id;
    await recAgent.patch(`/api/jobs/${openJob3Id}/publish`);

    draftJobId = (
      await recAgent.post('/api/jobs').send({
        title: 'Draft Role',
        description: 'Draft role that must not accept invitations or appear in search.',
        location: 'Remote',
        workMode: 'remote',
        employmentType: 'full_time',
        experienceMinYears: 1,
        skillsRequired: ['TypeScript'],
      })
    ).body.data.job.id;

    // Sync embeddings deterministically for tests
    await Promise.all([
      syncCandidateEmbedding(candActiveId, mockProvider),
      syncCandidateEmbedding(candOpenNoInviteId, mockProvider),
      syncJobEmbedding(openJobId, mockProvider),
      syncJobEmbedding(openJob2Id, mockProvider),
    ]);
  }, 60000);

  afterAll(async () => {
    setEmbeddingProviderOverride(null);
    try {
      const db = getDb();
      const compIds = [companyId, otherCompanyId].filter(Boolean);
      if (compIds.length > 0) {
        const compJobs = await db
          .select({ id: jobs.id })
          .from(jobs)
          .where(inArray(jobs.companyId, compIds));
        const jobIds = compJobs.map((j) => j.id);
        if (jobIds.length > 0) {
          await db.delete(jobInvitations).where(inArray(jobInvitations.jobId, jobIds));
          await db.delete(applications).where(inArray(applications.jobId, jobIds));
          await db.delete(jobs).where(inArray(jobs.id, jobIds));
        }
        await db.delete(companies).where(inArray(companies.id, compIds));
      }
      await db.delete(users).where(like(users.email, '%@hireflow-m10p3-test.local'));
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

  it('enforces privacy, availability exclusion, no PII, and hybrid ranking in GET /api/candidates/search', async () => {
    // Pending recruiter & candidate blocked
    expect((await pendingRecAgent.get('/api/candidates/search')).status).toBe(403);
    expect((await candActiveAgent.get('/api/candidates/search')).status).toBe(403);

    // Explicit not_looking filter rejected
    expect((await recAgent.get('/api/candidates/search?availability=not_looking')).status).toBe(400);

    // Search returns only discoverable non-not_looking candidates, never exposing email/phone
    const searchRes = await recAgent.get(
      '/api/candidates/search?q=TypeScript+PostgreSQL+backend&page=1&limit=10',
    );
    expect(searchRes.status).toBe(200);
    const candidates = searchRes.body.data.candidates as Array<{
      userId: string;
      email?: string;
      phone?: string;
      availability: string;
      allowInvitations: boolean;
      match: { matchScore: number; mode: string } | null;
    }>;
    const returnedIds = candidates.map((c) => c.userId);
    expect(returnedIds).toContain(candActiveId);
    expect(returnedIds).toContain(candOpenNoInviteId);
    expect(returnedIds).not.toContain(candHiddenId);
    expect(returnedIds).not.toContain(candNotLookingId);

    for (const c of candidates) {
      expect(c.email).toBeUndefined();
      expect(c.phone).toBeUndefined();
    }

    // TypeScript backend candidate ranks above Rust candidate for TypeScript query
    expect(candidates[0].userId).toBe(candActiveId);
    expect(candidates[0].match?.mode).toBe('hybrid');

    // Availability filter narrows results cleanly (without assuming an empty shared database)
    const activeOnly = await recAgent.get('/api/candidates/search?availability=actively_looking');
    expect(activeOnly.status).toBe(200);
    const activeCandidates = activeOnly.body.data.candidates as Array<{
      userId: string;
      availability: string;
    }>;
    const activeIds = activeCandidates.map((c) => c.userId);
    expect(activeIds).toContain(candActiveId);
    expect(activeIds).not.toContain(candOpenNoInviteId);
    expect(activeIds).not.toContain(candHiddenId);
    expect(activeIds).not.toContain(candNotLookingId);
    expect(activeCandidates.every((c) => c.availability === 'actively_looking')).toBe(true);
  }, 15000);

  it('supports job-specific matching, applicant-only contextual ranking, and semantic job discovery', async () => {
    // Cross-company recruiter blocked from job matches
    expect((await otherRecAgent.get(`/api/jobs/${openJobId}/matches`)).status).toBe(403);

    const matchesRes = await recAgent.get(`/api/jobs/${openJobId}/matches`);
    expect(matchesRes.status).toBe(200);
    const matches = matchesRes.body.data.matches as Array<{
      userId: string;
      email?: string;
      phone?: string;
      match: { matchScore: number; matchedSkills: string[] };
    }>;
    expect(matches.map((m) => m.userId)).not.toContain(candHiddenId);
    expect(matches.map((m) => m.userId)).not.toContain(candNotLookingId);
    expect(matches[0].userId).toBe(candActiveId);
    expect(matches[0].email).toBeUndefined();
    expect(matches[0].phone).toBeUndefined();

    // Only candActive and candNotLooking apply to openJob2Id -> applicants ranking ranks ONLY those 2
    await candActiveAgent.post('/api/applications').send({ jobId: openJob2Id });
    await candNotLookingAgent.post('/api/applications').send({ jobId: openJob2Id });

    const appsRanked = await recAgent.get(
      `/api/jobs/${openJob2Id}/applications?sortBy=matchScore&order=desc`,
    );
    expect(appsRanked.status).toBe(200);
    const appUsers = appsRanked.body.data.applications as Array<{
      candidateUserId: string;
      match: { matchScore: number };
    }>;
    expect(appUsers).toHaveLength(2);
    expect(appUsers.map((a) => a.candidateUserId)).not.toContain(candOpenNoInviteId);
    expect(appUsers[0].match.matchScore).toBeGreaterThanOrEqual(appUsers[1].match.matchScore);

    // Candidate semantic job discovery returns only open jobs ranked by matchScore
    const semJobs = await candActiveAgent.get('/api/jobs?mode=semantic');
    expect(semJobs.status).toBe(200);
    const jobList = semJobs.body.data.jobs as Array<{
      id: string;
      status: string;
      match: { matchScore: number };
    }>;
    expect(jobList.every((j) => j.status === 'open')).toBe(true);
    expect(jobList.map((j) => j.id)).not.toContain(draftJobId);
    const testJobsRanked = jobList.filter((j) => j.id === openJobId || j.id === openJob2Id);
    expect(testJobsRanked).toHaveLength(2);
    expect(testJobsRanked[0].id).toBe(openJobId);
    expect(testJobsRanked[0].match.matchScore).toBeGreaterThan(testJobsRanked[1].match.matchScore);
  }, 25000);

  it('enforces invitation eligibility, duplicate/cooldown/expiry protection, notifications, and no auto-apply', async () => {
    const tokRes = await candActiveAgent.post('/api/auth/socket-token');
    const candSocket = await connectClient(baseUrl, tokRes.body.data.token);

    try {
      // Blocked: hidden, allowInvitations=false, not_looking, draft job, cross-company job, already-applied
      const blockedResponses = await Promise.all([
        recAgent.post('/api/invitations').send({ jobId: openJobId, candidateUserId: candHiddenId }),
        recAgent
          .post('/api/invitations')
          .send({ jobId: openJobId, candidateUserId: candOpenNoInviteId }),
        recAgent
          .post('/api/invitations')
          .send({ jobId: openJobId, candidateUserId: candNotLookingId }),
        recAgent.post('/api/invitations').send({ jobId: draftJobId, candidateUserId: candActiveId }),
        otherRecAgent
          .post('/api/invitations')
          .send({ jobId: openJobId, candidateUserId: candActiveId }),
        recAgent.post('/api/invitations').send({ jobId: openJob2Id, candidateUserId: candActiveId }),
      ]);
      expect(blockedResponses.map((r) => r.status)).toEqual([403, 403, 403, 409, 403, 409]);

      // Concurrent duplicate pending invitation -> one 201, one 409 INVITATION_ALREADY_PENDING
      const notifPromise = new Promise<{ notification: { type: string; referenceId: string } }>(
        (resolve) => {
          candSocket.once('notification:new', resolve);
        },
      );

      const [inv1, inv2] = await Promise.all([
        recAgent.post('/api/invitations').send({
          jobId: openJobId,
          candidateUserId: candActiveId,
          message: 'We loved your TypeScript work!',
        }),
        recAgent.post('/api/invitations').send({
          jobId: openJobId,
          candidateUserId: candActiveId,
          message: 'Duplicate invite',
        }),
      ]);
      expect([inv1.status, inv2.status].sort((a, b) => a - b)).toEqual([201, 409]);
      const createdInv = (inv1.status === 201 ? inv1 : inv2).body.data.invitation as {
        id: string;
        status: string;
      };
      expect(createdInv.status).toBe('pending');

      const rtNotif = await notifPromise;
      expect(rtNotif.notification.type).toBe('job_invitation');
      expect(rtNotif.notification.referenceId).toBe(createdInv.id);

      // Candidate accepts -> status=accepted, NO application auto-created
      const acceptRes = await candActiveAgent
        .patch(`/api/invitations/${createdInv.id}/respond`)
        .send({ action: 'accept' });
      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.data.invitation.status).toBe('accepted');
      expect(acceptRes.body.data.invitation.respondedAt).toBeTruthy();

      const db = getDb();
      const autoApps = await db
        .select()
        .from(applications)
        .where(
          and(
            eq(applications.jobId, openJobId),
            eq(applications.candidateUserId, candActiveId),
          ),
        );
      expect(autoApps).toHaveLength(0);

      // Decline & cooldown on openJob3Id
      const inv3 = await recAgent.post('/api/invitations').send({
        jobId: openJob3Id,
        candidateUserId: candActiveId,
      });
      expect(inv3.status).toBe(201);
      const inv3Id = inv3.body.data.invitation.id as string;

      const declineRes = await candActiveAgent
        .patch(`/api/invitations/${inv3Id}/respond`)
        .send({ action: 'decline' });
      expect(declineRes.status).toBe(200);
      expect(declineRes.body.data.invitation.status).toBe('declined');

      // Re-inviting immediately hits 429 INVITATION_COOLDOWN
      const cooldownRes = await recAgent.post('/api/invitations').send({
        jobId: openJob3Id,
        candidateUserId: candActiveId,
      });
      expect(cooldownRes.status).toBe(429);
      expect(cooldownRes.body.error.code).toBe('INVITATION_COOLDOWN');

      // Expiry check: backdate an invitation's expiresAt -> respond returns 409 INVITATION_EXPIRED
      await db
        .update(jobInvitations)
        .set({ status: 'pending', expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(jobInvitations.id, inv3Id));

      const expiredRes = await candActiveAgent
        .patch(`/api/invitations/${inv3Id}/respond`)
        .send({ action: 'accept' });
      expect(expiredRes.status).toBe(409);
      expect(expiredRes.body.error.code).toBe('INVITATION_EXPIRED');

      // Candidate & recruiter list endpoints work
      const candList = await candActiveAgent.get('/api/invitations/me');
      expect(candList.status).toBe(200);
      expect(candList.body.data.invitations).toHaveLength(2);

      const recList = await recAgent.get('/api/invitations/company');
      expect(recList.status).toBe(200);
      expect(recList.body.data.invitations).toHaveLength(2);
    } finally {
      candSocket.disconnect();
    }
  }, 45000);

  it('ranks non-empty semantic job queries purely by query relevance, filters unrelated jobs, and preserves empty-query profile recommendations', async () => {
    const db = getDb();
    const googleRecEmail = `m10p3_google_${Date.now()}@hireflow.test`;
    const googleRecAgent = request.agent(app);
    let googleRecId = '';
    let googleCompanyId = '';

    const queryMockProvider: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText(text: string) {
        const lower = text.toLowerCase();
        if (lower.includes('google')) return makeNormalizedVector(40);
        if (lower.includes('quantitative') || lower.includes('trading')) {
          return makeNormalizedVector(50);
        }
        return makeNormalizedVector(90);
      },
    };

    try {
      const regRes = await googleRecAgent.post('/api/auth/recruiter/register').send({
        fullName: 'Google Recruiter',
        email: googleRecEmail,
        password: PASSWORD,
      });
      expect(regRes.status).toBe(201);
      googleRecId = regRes.body.data.user.id as string;

      await googleRecAgent.put('/api/profiles/recruiter/me').send({
        fullName: 'Google Recruiter',
        designation: 'Technical Recruiter',
      });

      const compRes = await googleRecAgent.post('/api/companies').send({
        name: `Google SearchTest ${Date.now()}`,
        industry: 'Cloud & AI',
        description: 'Global technology company.',
        headquarters: 'Mountain View',
      });
      expect(compRes.status).toBe(201);
      googleCompanyId = compRes.body.data.company.id as string;

      // Create a Google job, a quantitative trading job, and a failed-embedding job in parallel
      const [gJobRes, qJobRes, pendingJobRes] = await Promise.all([
        googleRecAgent.post('/api/jobs').send({
          title: 'Site Reliability Engineer',
          description: 'Maintain large-scale distributed cloud infrastructure and telemetry.',
          location: 'Bengaluru',
          workMode: 'hybrid',
          employmentType: 'full_time',
          experienceMinYears: 2,
          experienceMaxYears: 5,
          skillsRequired: ['Go', 'Kubernetes'],
        }),
        googleRecAgent.post('/api/jobs').send({
          title: 'Algorithmic Market Making Analyst',
          description: 'Build quantitative trading strategies and low-latency execution engines.',
          location: 'Mumbai',
          workMode: 'onsite',
          employmentType: 'full_time',
          experienceMinYears: 1,
          experienceMaxYears: 4,
          skillsRequired: ['C++', 'Python'],
        }),
        googleRecAgent.post('/api/jobs').send({
          title: 'Staff Go Distributed Systems Engineer',
          description: 'Architect resilient cloud-native microservices.',
          location: 'Remote',
          workMode: 'remote',
          employmentType: 'full_time',
          experienceMinYears: 4,
          experienceMaxYears: 8,
          skillsRequired: ['Go', 'Microservices'],
        }),
      ]);
      const gJobId = gJobRes.body.data.job.id as string;
      const qJobId = qJobRes.body.data.job.id as string;
      const pendingJobId = pendingJobRes.body.data.job.id as string;

      const [gPubRes, qPubRes, pPubRes] = await Promise.all([
        googleRecAgent.patch(`/api/jobs/${gJobId}/publish`),
        googleRecAgent.patch(`/api/jobs/${qJobId}/publish`),
        googleRecAgent.patch(`/api/jobs/${pendingJobId}/publish`),
      ]);
      expect(gPubRes.status).toBe(200);
      expect(qPubRes.status).toBe(200);
      expect(pPubRes.status).toBe(200);

      await Promise.all([
        syncJobEmbedding(gJobId, queryMockProvider),
        syncJobEmbedding(qJobId, queryMockProvider),
        db
          .update(jobs)
          .set({ embedding: null, embeddingHash: null, embeddingStatus: 'failed' })
          .where(eq(jobs.id, pendingJobId)),
      ]);

      setEmbeddingProviderOverride(queryMockProvider);

      // Run semantic & keyword queries in parallel
      const [
        googleSearchCand1,
        googleSearchCand2,
        quantRes,
        failedEmbRes,
        emptySemRes,
        kwRes,
      ] = await Promise.all([
        candActiveAgent.get('/api/jobs?mode=semantic&q=Google'),
        candNotLookingAgent.get('/api/jobs?mode=semantic&q=Google'),
        candActiveAgent.get('/api/jobs?mode=semantic&q=quantitative%20trading%20jobs'),
        candActiveAgent.get('/api/jobs?mode=semantic&q=Microservices%20Distributed'),
        candActiveAgent.get('/api/jobs?mode=semantic'),
        candActiveAgent.get('/api/jobs?mode=keyword&q=Google'),
      ]);

      // 1 & 2. Searching "Google" prioritizes Google jobs and excludes unrelated jobs (openJobId, openJob2Id)
      expect(googleSearchCand1.status).toBe(200);
      const gJobs1 = googleSearchCand1.body.data.jobs as Array<{
        id: string;
        company: { name: string };
        match: { matchScore: number; mode: string };
      }>;
      const gIds1 = gJobs1.map((j) => j.id);
      expect(gIds1).toContain(gJobId);
      expect(gIds1).toContain(pendingJobId); // companyName match works even with failed embedding!
      expect(gIds1).not.toContain(openJobId);
      expect(gIds1).not.toContain(openJob2Id);
      expect(gJobs1.find((j) => j.id === pendingJobId)?.match.mode).toBe('deterministic');
      expect(gJobs1.find((j) => j.id === gJobId)?.match.mode).toBe('deterministic');

      // 3. Candidate profile does NOT influence non-empty query ranking
      expect(googleSearchCand2.status).toBe(200);
      const gJobs2 = googleSearchCand2.body.data.jobs as Array<{
        id: string;
        match: { matchScore: number };
      }>;
      expect(gJobs2.map((j) => j.id)).toEqual(gIds1);
      expect(gJobs2[0].match.matchScore).toBe(gJobs1[0].match.matchScore);

      // 4. Natural-language query "quantitative trading jobs" returns quantitative job & excludes unrelated
      expect(quantRes.status).toBe(200);
      const quantIds = (quantRes.body.data.jobs as Array<{ id: string }>).map((j) => j.id);
      expect(quantIds).toContain(qJobId);
      expect(quantIds).not.toContain(gJobId);
      expect(quantIds).not.toContain(openJobId);
      expect(quantIds).not.toContain(openJob2Id);

      // 5. Pending/failed embedding deterministic query matching works on job title/skills
      expect(failedEmbRes.status).toBe(200);
      const failedJobs = failedEmbRes.body.data.jobs as Array<{
        id: string;
        match: { mode: string };
      }>;
      const matchedPending = failedJobs.find((j) => j.id === pendingJobId);
      expect(matchedPending).toBeDefined();
      expect(matchedPending?.match.mode).toBe('deterministic');
      expect(failedJobs.map((j) => j.id)).not.toContain(qJobId);

      // 6. Empty-query semantic mode still uses candidate profile ranking
      expect(emptySemRes.status).toBe(200);
      const emptySemJobs = emptySemRes.body.data.jobs as Array<{
        id: string;
        match: { matchScore: number };
      }>;
      const tsJob = emptySemJobs.find((j) => j.id === openJobId);
      const rustJob = emptySemJobs.find((j) => j.id === openJob2Id);
      expect(tsJob).toBeDefined();
      expect(rustJob).toBeDefined();
      expect(tsJob!.match.matchScore).toBeGreaterThan(rustJob!.match.matchScore);

      // 7. Existing keyword search remains unchanged
      expect(kwRes.status).toBe(200);
      const kwIds = (kwRes.body.data.jobs as Array<{ id: string }>).map((j) => j.id);
      expect(kwIds).toContain(gJobId);
      expect(kwIds).not.toContain(openJobId);
    } finally {
      setEmbeddingProviderOverride(null);
      if (googleCompanyId) {
        await db.delete(jobs).where(eq(jobs.companyId, googleCompanyId));
        await db.delete(companies).where(eq(companies.id, googleCompanyId));
      }
      if (googleRecId) {
        await db.delete(users).where(eq(users.id, googleRecId));
      }
    }
  }, 30000);

  it('deduplicates concurrent lazy job embedding syncs and allows retries after failure', async () => {
    const db = getDb();

    try {
      // 1. Concurrent lazy sync requests -> only ONE RETRIEVAL_DOCUMENT call for the same stale job
      let docEmbedCalls = 0;
      const countingProvider: EmbeddingProvider = {
        modelName: 'gemini-embedding-001',
        dimensions: EMBEDDING_DIMENSIONS,
        async embedText(_text, taskType) {
          if (taskType === 'RETRIEVAL_DOCUMENT') {
            docEmbedCalls++;
          }
          await new Promise((r) => setTimeout(r, 40));
          return makeNormalizedVector(0);
        },
      };
      setEmbeddingProviderOverride(countingProvider);

      await db
        .update(jobs)
        .set({
          embedding: makeNormalizedVector(15),
          embeddingHash: 'stale_concurrent_hash',
          embeddingModel: 'gemini-embedding-001',
          embeddingStatus: 'ready',
        })
        .where(eq(jobs.id, openJobId));

      // Under providerOverride, read-path resolvers MUST NOT mutate or sync stale DB embeddings
      await candActiveAgent.get('/api/jobs?mode=semantic&q=TypeScript');
      expect(docEmbedCalls).toBe(0);
      const [untouchedByOverride] = await db
        .select({ embeddingHash: jobs.embeddingHash, embeddingStatus: jobs.embeddingStatus })
        .from(jobs)
        .where(eq(jobs.id, openJobId))
        .limit(1);
      expect(untouchedByOverride?.embeddingHash).toBe('stale_concurrent_hash');
      expect(untouchedByOverride?.embeddingStatus).toBe('ready');

      // Direct concurrent triggerJobEmbeddingSync calls on isolated openJobId deduplicate to 1 call
      await Promise.all([
        triggerJobEmbeddingSync(openJobId),
        triggerJobEmbeddingSync(openJobId),
        triggerJobEmbeddingSync(openJobId),
      ]);
      expect(docEmbedCalls).toBe(1);

      // 2. Failed sync allows a later retry
      const failingProvider: EmbeddingProvider = {
        modelName: 'gemini-embedding-001',
        dimensions: EMBEDDING_DIMENSIONS,
        async embedText() {
          throw new Error('Simulated transient provider outage');
        },
      };
      setEmbeddingProviderOverride(failingProvider);
      await db
        .update(jobs)
        .set({ embeddingHash: null, embeddingStatus: 'pending' })
        .where(eq(jobs.id, openJobId));

      const failedResult = await triggerJobEmbeddingSync(openJobId);
      expect(failedResult?.status).toBe('failed');

      const [afterFail] = await db
        .select({ embeddingStatus: jobs.embeddingStatus })
        .from(jobs)
        .where(eq(jobs.id, openJobId))
        .limit(1);
      expect(afterFail?.embeddingStatus).toBe('failed');

      let retryCalls = 0;
      const retryProvider: EmbeddingProvider = {
        modelName: 'gemini-embedding-001',
        dimensions: EMBEDDING_DIMENSIONS,
        async embedText() {
          retryCalls++;
          return makeNormalizedVector(0);
        },
      };
      setEmbeddingProviderOverride(retryProvider);
      const retryResult = await triggerJobEmbeddingSync(openJobId);
      expect(retryResult?.status).toBe('ready');
      expect(retryCalls).toBe(1);
    } finally {
      setEmbeddingProviderOverride(null);
    }
  }, 30000);

  it('invalidates stale job embeddings across sibling matching and applicant endpoints', async () => {
    const db = getDb();

    try {
      setEmbeddingProviderOverride('disabled');
      expect(getActiveEmbeddingProvider()).toBeNull();

      await candActiveAgent.post('/api/applications').send({ jobId: openJob2Id });

      await db
        .update(jobs)
        .set({
          embedding: makeNormalizedVector(5),
          embeddingHash: 'stale_sibling_matches_hash',
          embeddingModel: 'gemini-embedding-001',
          embeddingStatus: 'ready',
        })
        .where(eq(jobs.id, openJob2Id));

      const staleMatchesRes = await recAgent.get(`/api/jobs/${openJob2Id}/matches`);
      expect(staleMatchesRes.status).toBe(200);
      const siblingMatches = staleMatchesRes.body.data.matches as Array<{
        match: { mode: string; semanticScore: number | null };
      }>;
      expect(siblingMatches.length).toBeGreaterThan(0);
      expect(siblingMatches.every((m) => m.match.mode === 'deterministic')).toBe(true);
      expect(siblingMatches.every((m) => m.match.semanticScore === null)).toBe(true);

      const [dbAfterMatches] = await db
        .select({ embeddingStatus: jobs.embeddingStatus, embeddingHash: jobs.embeddingHash })
        .from(jobs)
        .where(eq(jobs.id, openJob2Id))
        .limit(1);
      // Provider override prevents resolver DB mutation while still refusing to score with stale vectors
      expect(dbAfterMatches?.embeddingStatus).toBe('ready');
      expect(dbAfterMatches?.embeddingHash).toBe('stale_sibling_matches_hash');

      // Direct conditional invalidation helper clears the stale ready hash safely
      await invalidateStaleJobEmbedding(openJob2Id, 'stale_sibling_matches_hash');
      const [afterExplicitInvalidate] = await db
        .select({ embeddingStatus: jobs.embeddingStatus, embeddingHash: jobs.embeddingHash })
        .from(jobs)
        .where(eq(jobs.id, openJob2Id))
        .limit(1);
      expect(afterExplicitInvalidate?.embeddingStatus).toBe('pending');
      expect(afterExplicitInvalidate?.embeddingHash).toBeNull();

      await db
        .update(jobs)
        .set({
          embedding: makeNormalizedVector(5),
          embeddingHash: 'stale_sibling_apps_hash',
          embeddingModel: 'gemini-embedding-001',
          embeddingStatus: 'ready',
        })
        .where(eq(jobs.id, openJob2Id));

      const staleAppsRes = await recAgent.get(
        `/api/jobs/${openJob2Id}/applications?sortBy=matchScore&order=desc`,
      );
      expect(staleAppsRes.status).toBe(200);
      const siblingApps = staleAppsRes.body.data.applications as Array<{
        match: { mode: string; semanticScore: number | null };
      }>;
      expect(siblingApps.length).toBeGreaterThan(0);
      expect(siblingApps.every((a) => a.match.mode === 'deterministic')).toBe(true);
      expect(siblingApps.every((a) => a.match.semanticScore === null)).toBe(true);

      const [dbAfterApps] = await db
        .select({ embeddingStatus: jobs.embeddingStatus, embeddingHash: jobs.embeddingHash })
        .from(jobs)
        .where(eq(jobs.id, openJob2Id))
        .limit(1);
      expect(dbAfterApps?.embeddingStatus).toBe('ready');
      expect(dbAfterApps?.embeddingHash).toBe('stale_sibling_apps_hash');
    } finally {
      setEmbeddingProviderOverride(null);
    }
  }, 30000);

  it('preserves deterministic search and invalidates stale embeddings when Gemini provider is missing, using companyName in scoring', async () => {
    const db = getDb();

    try {
      setEmbeddingProviderOverride('disabled');
      expect(getActiveEmbeddingProvider()).toBeNull();

      await db
        .update(jobs)
        .set({
          embedding: makeNormalizedVector(5),
          embeddingHash: 'stale_jobs_search_hash',
          embeddingModel: 'gemini-embedding-001',
          embeddingStatus: 'ready',
        })
        .where(eq(jobs.id, openJob2Id));

      const noProviderSearch = await candActiveAgent.get('/api/jobs?mode=semantic&q=Rust');
      expect(noProviderSearch.status).toBe(200);
      const rustHit = (
        noProviderSearch.body.data.jobs as Array<{
          id: string;
          match: { mode: string; semanticScore: number | null };
        }>
      ).find((j) => j.id === openJob2Id);
      expect(rustHit).toBeDefined();
      expect(rustHit?.match.mode).toBe('deterministic');
      expect(rustHit?.match.semanticScore).toBeNull();

      const [dbAfterNoProviderSearch] = await db
        .select({ embeddingStatus: jobs.embeddingStatus, embeddingHash: jobs.embeddingHash })
        .from(jobs)
        .where(eq(jobs.id, openJob2Id))
        .limit(1);
      expect(dbAfterNoProviderSearch?.embeddingStatus).toBe('ready');
      expect(dbAfterNoProviderSearch?.embeddingHash).toBe('stale_jobs_search_hash');

      const baseJobInput = {
        title: 'Backend Engineer',
        description: 'Build reliable APIs.',
        skillsRequired: [],
        workMode: 'remote',
        employmentType: 'full_time',
        location: 'Remote',
        experienceMinYears: 1,
        experienceMaxYears: 5,
        industry: 'Software',
      };
      const candidateMentioningCompany = {
        location: 'Remote',
        summary: 'Interested in working with AcmeQuantumSystems engineering teams.',
        skills: [],
        experience: [],
        education: [],
      };
      const withCompanyScore = scoreCandidateForJob(
        { ...baseJobInput, companyName: 'AcmeQuantumSystems' },
        candidateMentioningCompany,
      );
      const withoutCompanyScore = scoreCandidateForJob(baseJobInput, candidateMentioningCompany);
      // Phase A: companyName is excluded from role-only canonical text and role matching scores
      expect(withCompanyScore.matchScore).toBe(withoutCompanyScore.matchScore);
      // Company search continues to match companyName separately in query matching
      expect(
        scoreJobForQuery(
          'AcmeQuantumSystems',
          { ...baseJobInput, companyName: 'AcmeQuantumSystems' },
          null,
        ).isRelevant,
      ).toBe(true);
    } finally {
      setEmbeddingProviderOverride(null);
    }
  }, 30000);

  it('passes normalized query to embedding generation while preserving original display query and supporting NL skill & alias discovery', async () => {
    const embeddedQueries: string[] = [];
    const spyProvider: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText(text, taskType) {
        if (taskType === 'RETRIEVAL_QUERY') {
          embeddedQueries.push(text);
        }
        return makeNormalizedVector(0);
      },
    };

    try {
      setEmbeddingProviderOverride(spyProvider);

      const rawNlQuery = 'backand enginnering with NodeJS';
      const candSearch = await recAgent.get(
        `/api/candidates/search?q=${encodeURIComponent(rawNlQuery)}`,
      );
      expect(candSearch.status).toBe(200);
      expect(embeddedQueries[0]).toBe('backend engineering with NodeJS');
      expect(candSearch.body.data.query.originalQuery).toBe(rawNlQuery);
      expect(candSearch.body.data.query.normalizedQuery).toBe('backend engineering with NodeJS');
      expect(candSearch.body.data.query.wasNormalized).toBe(true);

      const activeCand = (
        candSearch.body.data.candidates as Array<{
          userId: string;
          match: { skillScore: number; matchedSkills: string[]; mode: string };
        }>
      ).find((c) => c.userId === candActiveId);
      expect(activeCand).toBeDefined();
      expect(activeCand?.match.mode).toBe('hybrid');
      expect(activeCand?.match.skillScore).toBe(100);
      expect(activeCand?.match.matchedSkills).toEqual(expect.arrayContaining(['Node.js']));

      // Structured alias filter (TS matches candidate with TypeScript) & strict unknown skill excludes
      const tsAliasFilter = await recAgent.get('/api/candidates/search?skills=TS');
      expect(tsAliasFilter.status).toBe(200);
      expect(
        (tsAliasFilter.body.data.candidates as Array<{ userId: string }>).map((c) => c.userId),
      ).toContain(candActiveId);

      // Job search also normalizes typos for embedding & preserves originalQuery
      const rawJobQuery = 'backand enginnering';
      const jobSearch = await candActiveAgent.get(
        `/api/jobs?mode=semantic&q=${encodeURIComponent(rawJobQuery)}`,
      );
      expect(jobSearch.status).toBe(200);
      expect(embeddedQueries[1]).toBe('backend engineering');
      expect(jobSearch.body.data.query.originalQuery).toBe(rawJobQuery);
      expect(jobSearch.body.data.query.normalizedQuery).toBe('backend engineering');
    } finally {
      setEmbeddingProviderOverride(null);
    }
  }, 30000);

  it('handles Candidate Jobs readiness, model compatibility, and query embedding failure fallbacks accurately', async () => {
    const db = getDb();
    try {
      // 1. Model mismatch on job falls back to deterministic for empty-query recommendations
      await syncJobEmbedding(openJobId, mockProvider);
      await syncCandidateEmbedding(candActiveId, mockProvider);
      await db
        .update(jobs)
        .set({ embeddingModel: 'legacy-embedding-model' })
        .where(eq(jobs.id, openJobId));

      setEmbeddingProviderOverride(mockProvider);
      const mismatchRes = await candActiveAgent.get('/api/jobs?mode=semantic');
      expect(mismatchRes.status).toBe(200);
      const mismatchJob = (
        mismatchRes.body.data.jobs as Array<{
          id: string;
          match: { mode: string; evidence: string[] };
        }>
      ).find((j) => j.id === openJobId);
      expect(mismatchJob?.match.mode).toBe('deterministic');
      expect(mismatchJob?.match.evidence).toContain(
        'Scored using deterministic skill & keyword fallback',
      );

      // Restoring compatible model returns hybrid mode
      await db
        .update(jobs)
        .set({ embeddingModel: mockProvider.modelName })
        .where(eq(jobs.id, openJobId));
      const hybridRes = await candActiveAgent.get('/api/jobs?mode=semantic');
      expect(hybridRes.status).toBe(200);
      const hybridJob = (
        hybridRes.body.data.jobs as Array<{ id: string; match: { mode: string } }>
      ).find((j) => j.id === openJobId);
      expect(hybridJob?.match.mode).toBe('hybrid');

      // 2. Query embedding error on non-empty semantic query gracefully falls back to deterministic
      const queryErrorProvider: EmbeddingProvider = {
        modelName: 'gemini-embedding-001',
        dimensions: EMBEDDING_DIMENSIONS,
        async embedText() {
          throw new Error('Simulated query embedding failure');
        },
      };
      setEmbeddingProviderOverride(queryErrorProvider);
      const qErrRes = await candActiveAgent.get('/api/jobs?mode=semantic&q=TypeScript');
      expect(qErrRes.status).toBe(200);
      const qErrJob = (
        qErrRes.body.data.jobs as Array<{ id: string; match: { mode: string } }>
      ).find((j) => j.id === openJobId);
      expect(qErrJob?.match.mode).toBe('deterministic');
    } finally {
      setEmbeddingProviderOverride(null);
      await syncJobEmbedding(openJobId, mockProvider);
    }
  }, 30000);

  it('enforces mandatory vs preferred NL location extraction, typos with location, privacy, and structured filters in GET /api/candidates/search', async () => {
    const embeddedQueries: string[] = [];
    const locMockProvider: EmbeddingProvider = {
      modelName: 'gemini-embedding-001',
      dimensions: EMBEDDING_DIMENSIONS,
      async embedText(text, taskType) {
        if (taskType === 'RETRIEVAL_QUERY') embeddedQueries.push(text);
        return makeNormalizedVector(0);
      },
    };

    try {
      setEmbeddingProviderOverride(locMockProvider);

      // Mandatory location with city alias ("Bangalore" -> matches "Bengaluru" candActiveId, excludes "Remote" candOpenNoInviteId and private candHiddenId/candNotLookingId)
      const mandatoryRes = await recAgent.get(
        `/api/candidates/search?q=${encodeURIComponent('backand enginnering located in Bangalore')}`,
      );
      expect(mandatoryRes.status).toBe(200);
      expect(mandatoryRes.body.data.query.mandatoryLocation).toBe('Bangalore');
      expect(mandatoryRes.body.data.query.preferredLocation).toBeNull();
      expect(mandatoryRes.body.data.query.normalizedQuery).toBe('backend engineering');
      expect(embeddedQueries[0]).toBe('backend engineering');

      const mandatoryIds = (mandatoryRes.body.data.candidates as Array<{ userId: string }>).map(
        (c) => c.userId,
      );
      expect(mandatoryIds).toContain(candActiveId);
      expect(mandatoryIds).not.toContain(candOpenNoInviteId); // Remote != Bangalore/Bengaluru
      expect(mandatoryIds).not.toContain(candHiddenId); // privacy still enforced
      expect(mandatoryIds).not.toContain(candNotLookingId); // availability exclusion still enforced

      // Preferred location ("preferably in Bengaluru") must NOT exclude "Remote" candOpenNoInviteId, and boosts candActiveId
      const preferredRes = await recAgent.get(
        `/api/candidates/search?q=${encodeURIComponent('PostgreSQL developer, preferably in Bengaluru')}`,
      );
      expect(preferredRes.status).toBe(200);
      expect(preferredRes.body.data.query.mandatoryLocation).toBeNull();
      expect(preferredRes.body.data.query.preferredLocation).toBe('Bengaluru');

      const prefCandidates = preferredRes.body.data.candidates as Array<{
        userId: string;
        match: { matchScore: number; evidence: string[] };
      }>;
      const prefIds = prefCandidates.map((c) => c.userId);
      expect(prefIds).toContain(candActiveId);
      expect(prefIds).toContain(candOpenNoInviteId); // NOT excluded!
      const blrHit = prefCandidates.find((c) => c.userId === candActiveId);
      const remoteHit = prefCandidates.find((c) => c.userId === candOpenNoInviteId);
      expect(blrHit!.match.matchScore).toBeGreaterThan(remoteHit!.match.matchScore);
      expect(blrHit!.match.evidence).toContain('Preferred location match: Bengaluru');

      // Structured location filter works consistently and default reset params return clean results
      const structLocRes = await recAgent.get('/api/candidates/search?location=Remote');
      expect(structLocRes.status).toBe(200);
      const structIds = (structLocRes.body.data.candidates as Array<{ userId: string }>).map(
        (c) => c.userId,
      );
      expect(structIds).toContain(candOpenNoInviteId);
      expect(structIds).not.toContain(candActiveId);

      const resetDefaultRes = await recAgent.get('/api/candidates/search?page=1&limit=20');
      expect(resetDefaultRes.status).toBe(200);
      const resetIds = (resetDefaultRes.body.data.candidates as Array<{ userId: string }>).map(
        (c) => c.userId,
      );
      expect(resetIds).toContain(candActiveId);
      expect(resetIds).toContain(candOpenNoInviteId);
    } finally {
      setEmbeddingProviderOverride(null);
    }
  }, 30000);

  it('supports country/US city job discovery ("jobs in America", "United States", "San Francisco") and Full Stack skill ranking', async () => {
    const db = getDb();
    const usRecEmail = `m10p3_usjobs_${Date.now()}@hireflow.test`;
    const usRecAgent = request.agent(app);
    const sfCandEmail = `m10p3_sfcand_${Date.now()}@hireflow.test`;
    const sfCandAgent = request.agent(app);
    const mumbaiCandEmail = `m10p3_mumcand_${Date.now()}@hireflow.test`;
    const mumbaiCandAgent = request.agent(app);
    let usRecId = '';
    let sfCandId = '';
    let mumbaiCandId = '';
    let usCompanyId = '';

    try {
      const [uRec, sCand, mCand] = await Promise.all([
        usRecAgent.post('/api/auth/recruiter/register').send({
          fullName: 'US Discovery Recruiter',
          email: usRecEmail,
          password: PASSWORD,
        }),
        sfCandAgent.post('/api/auth/candidate/register').send({
          fullName: 'SF US Candidate',
          email: sfCandEmail,
          password: PASSWORD,
        }),
        mumbaiCandAgent.post('/api/auth/candidate/register').send({
          fullName: 'Mumbai Frontend Candidate',
          email: mumbaiCandEmail,
          password: PASSWORD,
        }),
      ]);
      usRecId = uRec.body.data.user.id;
      sfCandId = sCand.body.data.user.id;
      mumbaiCandId = mCand.body.data.user.id;

      await Promise.all([
        usRecAgent.put('/api/profiles/recruiter/me').send({
          fullName: 'US Discovery Recruiter',
          designation: 'Talent Lead',
        }),
        sfCandAgent.put('/api/profiles/candidate/me').send({
          fullName: 'SF US Candidate',
          location: 'San Francisco, USA',
          summary: 'Backend engineer building scalable Go and PostgreSQL microservices.',
          skills: ['Go', 'PostgreSQL', 'Node.js'],
          education: [],
          experience: [],
          availability: 'actively_looking',
          isDiscoverable: true,
        }),
        mumbaiCandAgent.put('/api/profiles/candidate/me').send({
          fullName: 'Mumbai Frontend Candidate',
          location: 'Mumbai, India',
          summary: 'Frontend React and TypeScript UI engineer.',
          skills: ['React', 'TypeScript', 'CSS'],
          education: [],
          experience: [],
          availability: 'actively_looking',
          isDiscoverable: true,
        }),
      ]);

      const compRes = await usRecAgent.post('/api/companies').send({
        name: `US Discovery Co ${Date.now()}`,
        industry: 'Technology',
        description: 'US and global engineering roles.',
      });
      usCompanyId = compRes.body.data.company.id;

      const [nyJobRes, sfBackendJobRes, blrFsJobRes] = await Promise.all([
        usRecAgent.post('/api/jobs').send({
          title: 'NY Data Analyst',
          description: 'Analyze product metrics and financial models.',
          location: 'New York',
          workMode: 'onsite',
          employmentType: 'full_time',
          experienceMinYears: 0,
          skillsRequired: ['Python', 'SQL'],
        }),
        usRecAgent.post('/api/jobs').send({
          title: 'SF Backend Engineer',
          description: 'Build distributed backend APIs with Node.js and PostgreSQL.',
          location: 'San Francisco, USA',
          workMode: 'hybrid',
          employmentType: 'full_time',
          experienceMinYears: 0,
          skillsRequired: ['Node.js', 'PostgreSQL'],
        }),
        usRecAgent.post('/api/jobs').send({
          title: 'BLR Full Stack Developer',
          description: 'Build React and Node.js applications backed by SQL and NoSQL stores.',
          location: 'Bengaluru, India',
          workMode: 'hybrid',
          employmentType: 'full_time',
          experienceMinYears: 0,
          skillsRequired: ['TypeScript', 'React', 'Node.js', 'SQL', 'NoSQL'],
        }),
      ]);

      const nyJobId = nyJobRes.body.data.job.id as string;
      const sfBackendJobId = sfBackendJobRes.body.data.job.id as string;
      const blrFsJobId = blrFsJobRes.body.data.job.id as string;

      await Promise.all([
        usRecAgent.patch(`/api/jobs/${nyJobId}/publish`),
        usRecAgent.patch(`/api/jobs/${sfBackendJobId}/publish`),
        usRecAgent.patch(`/api/jobs/${blrFsJobId}/publish`),
      ]);

      setEmbeddingProviderOverride('disabled');

      // 1 & 2. "Find jobs in America" and "Find jobs in the United States" return BOTH NY and SF, excluding Bengaluru
      const [americaJobsRes, usJobsRes, sfBackendRes] = await Promise.all([
        candActiveAgent.get(`/api/jobs?mode=semantic&q=${encodeURIComponent('Find jobs in America')}`),
        candActiveAgent.get(
          `/api/jobs?mode=semantic&q=${encodeURIComponent('Find jobs in the United States')}`,
        ),
        candActiveAgent.get(
          `/api/jobs?mode=semantic&q=${encodeURIComponent('Find backend jobs in San Francisco')}`,
        ),
      ]);

      expect(americaJobsRes.status).toBe(200);
      const americaIds = (americaJobsRes.body.data.jobs as Array<{ id: string }>).map((j) => j.id);
      expect(americaIds).toContain(nyJobId);
      expect(americaIds).toContain(sfBackendJobId);
      expect(americaIds).not.toContain(blrFsJobId);

      expect(usJobsRes.status).toBe(200);
      const usIds = (usJobsRes.body.data.jobs as Array<{ id: string }>).map((j) => j.id);
      expect(usIds).toContain(nyJobId);
      expect(usIds).toContain(sfBackendJobId);
      expect(usIds).not.toContain(blrFsJobId);

      // 3. "Find backend jobs in San Francisco" preserves city constraint (includes SF backend, excludes NY & BLR)
      expect(sfBackendRes.status).toBe(200);
      const sfIds = (sfBackendRes.body.data.jobs as Array<{ id: string }>).map((j) => j.id);
      expect(sfIds).toContain(sfBackendJobId);
      expect(sfIds).not.toContain(nyJobId);
      expect(sfIds).not.toContain(blrFsJobId);

      // 4. Recruiter: "Find backend developers in America" finds US candidate, excludes India candidate
      const usCandsRes = await recAgent.get(
        `/api/candidates/search?q=${encodeURIComponent('Find backend developers in America')}`,
      );
      expect(usCandsRes.status).toBe(200);
      const usCandIds = (usCandsRes.body.data.candidates as Array<{ userId: string }>).map(
        (c) => c.userId,
      );
      expect(usCandIds).toContain(sfCandId);
      expect(usCandIds).not.toContain(mumbaiCandId);
      expect(usCandIds).not.toContain(candActiveId);

      // 5. Recruiter: "Find frontend developers preferably in Mumbai" boosts Mumbai without excluding Bengaluru
      const mumPrefRes = await recAgent.get(
        `/api/candidates/search?q=${encodeURIComponent('Find frontend developers preferably in Mumbai')}`,
      );
      expect(mumPrefRes.status).toBe(200);
      const mumPrefCands = mumPrefRes.body.data.candidates as Array<{
        userId: string;
        match: { matchScore: number; evidence: string[] };
      }>;
      const mumIds = mumPrefCands.map((c) => c.userId);
      expect(mumIds).toContain(mumbaiCandId);
      expect(mumIds).toContain(candActiveId); // NOT excluded!
      const mumHit = mumPrefCands.find((c) => c.userId === mumbaiCandId);
      expect(mumHit?.match.evidence).toContain('Preferred location match: Mumbai, India');
    } finally {
      setEmbeddingProviderOverride(null);
      if (usCompanyId) {
        await db.delete(jobs).where(eq(jobs.companyId, usCompanyId));
        await db.delete(companies).where(eq(companies.id, usCompanyId));
      }
      const cleanupIds = [usRecId, sfCandId, mumbaiCandId].filter(Boolean);
      if (cleanupIds.length > 0) {
        await db.delete(users).where(inArray(users.id, cleanupIds));
      }
    }
  }, 30000);
});
