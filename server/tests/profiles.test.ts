import { like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { users } from '../src/db/schema.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const CAND_1_EMAIL = `cand1-${RUN_ID}@hireflow-profile-test.local`;
const CAND_2_EMAIL = `cand2-${RUN_ID}@hireflow-profile-test.local`;
const REC_1_EMAIL = `rec1-${RUN_ID}@hireflow-profile-test.local`;
const REC_2_EMAIL = `rec2-${RUN_ID}@hireflow-profile-test.local`;
const PASSWORD = 'StrongPassword123';

describe('M5 Candidate & Recruiter Profiles', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const cand1Agent = request.agent(app);
  const cand2Agent = request.agent(app);
  const rec1Agent = request.agent(app);
  const rec2Agent = request.agent(app);

  let cand1Id = '';
  let cand2Id = '';
  let rec1Id = '';
  let rec2Id = '';

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    const c1 = await cand1Agent.post('/api/auth/candidate/register').send({
      fullName: 'Candidate One',
      email: CAND_1_EMAIL,
      password: PASSWORD,
    });
    cand1Id = c1.body.data.user.id;

    const c2 = await cand2Agent.post('/api/auth/candidate/register').send({
      fullName: 'Candidate Two',
      email: CAND_2_EMAIL,
      password: PASSWORD,
    });
    cand2Id = c2.body.data.user.id;

    const r1 = await rec1Agent.post('/api/auth/recruiter/register').send({
      fullName: 'Recruiter One',
      email: REC_1_EMAIL,
      password: PASSWORD,
    });
    rec1Id = r1.body.data.user.id;

    const r2 = await rec2Agent.post('/api/auth/recruiter/register').send({
      fullName: 'Recruiter Two',
      email: REC_2_EMAIL,
      password: PASSWORD,
    });
    rec2Id = r2.body.data.user.id;
  });

  afterAll(async () => {
    try {
      const db = getDb();
      await db.delete(users).where(like(users.email, '%@hireflow-profile-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('rejects unauthenticated access to profile endpoints with 401', async () => {
    const r1 = await request(app).get('/api/profiles/candidate/me');
    const r2 = await request(app).get('/api/profiles/recruiter/me');
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
  });

  it('creates, retrieves, and updates a candidate profile without duplicating user fields', async () => {
    const initialGet = await cand1Agent.get('/api/profiles/candidate/me');
    expect(initialGet.status).toBe(200);
    expect(initialGet.body.data.profile).toBeNull();

    const createRes = await cand1Agent.put('/api/profiles/candidate/me').send({
      fullName: 'Candidate One Updated',
      phone: '+91 9876543210',
      location: 'Bengaluru, India',
      summary: 'Full-stack TypeScript engineer building scalable web applications.',
      skills: ['TypeScript', 'React', 'Node.js', 'TypeScript'],
      education: [
        {
          institution: 'NIT Karnataka',
          degree: 'B.Tech',
          fieldOfStudy: 'Computer Science',
          startYear: '2020',
          endYear: '2024',
        },
      ],
      experience: [
        {
          company: 'TechCorp',
          title: 'Software Engineer',
          startDate: 'Jun 2024',
          endDate: 'Present',
          description: 'Built REST APIs and React dashboards.',
        },
      ],
      resumeUrl: 'https://example.com/resume.pdf',
      portfolioUrl: 'https://cand1.dev',
      linkedinUrl: 'https://linkedin.com/in/cand1',
      githubUrl: 'https://github.com/cand1',
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.profile.userId).toBe(cand1Id);
    expect(createRes.body.data.profile.fullName).toBe('Candidate One Updated');
    expect(createRes.body.data.profile.skills).toEqual(['TypeScript', 'React', 'Node.js']);

    const updateRes = await cand1Agent.put('/api/profiles/candidate/me').send({
      fullName: 'Candidate One Final',
      phone: '',
      location: 'Remote',
      summary: 'Updated professional summary with more than ten characters.',
      skills: ['TypeScript', 'PostgreSQL'],
      education: [],
      experience: [],
      resumeUrl: '',
      portfolioUrl: '',
      linkedinUrl: '',
      githubUrl: '',
    });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.profile.fullName).toBe('Candidate One Final');
    expect(updateRes.body.data.profile.location).toBe('Remote');
    expect(updateRes.body.data.profile.phone).toBeNull();

    const fetchRes = await cand1Agent.get('/api/profiles/candidate/me');
    expect(fetchRes.status).toBe(200);
    expect(fetchRes.body.data.user.fullName).toBe('Candidate One Final');
    expect(fetchRes.body.data.profile.skills).toEqual(['TypeScript', 'PostgreSQL']);
  });

  it('creates, retrieves, and updates a recruiter profile', async () => {
    const initialGet = await rec1Agent.get('/api/profiles/recruiter/me');
    expect(initialGet.status).toBe(200);
    expect(initialGet.body.data.profile).toBeNull();

    const createRes = await rec1Agent.put('/api/profiles/recruiter/me').send({
      fullName: 'Recruiter One Updated',
      phone: '+91 9123456789',
      designation: 'Lead Technical Recruiter',
      linkedinUrl: 'https://linkedin.com/in/rec1',
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.profile.userId).toBe(rec1Id);
    expect(createRes.body.data.profile.designation).toBe('Lead Technical Recruiter');

    const updateRes = await rec1Agent.put('/api/profiles/recruiter/me').send({
      fullName: 'Recruiter One Updated',
      phone: null,
      designation: 'Head of Talent',
      linkedinUrl: null,
    });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.profile.designation).toBe('Head of Talent');
  });

  it('enforces role-based access control between candidate and recruiter endpoints', async () => {
    const candOnRec = await cand1Agent.get('/api/profiles/recruiter/me');
    expect(candOnRec.status).toBe(403);
    expect(candOnRec.body.error.code).toBe('FORBIDDEN');

    const recOnCand = await rec1Agent.get('/api/profiles/candidate/me');
    expect(recOnCand.status).toBe(403);
    expect(recOnCand.body.error.code).toBe('FORBIDDEN');
  });

  it('enforces ownership protection so users cannot view or modify another user profile', async () => {
    const candGetOther = await cand1Agent.get(`/api/profiles/candidate/${cand2Id}`);
    expect(candGetOther.status).toBe(403);
    expect(candGetOther.body.error.code).toBe('FORBIDDEN');

    const candPutOther = await cand1Agent.put(`/api/profiles/candidate/${cand2Id}`).send({
      fullName: 'Hijacked',
      location: 'Nowhere',
      summary: 'Should be rejected by ownership middleware.',
      skills: ['JS'],
      education: [],
      experience: [],
    });
    expect(candPutOther.status).toBe(403);

    const recGetOther = await rec1Agent.get(`/api/profiles/recruiter/${rec2Id}`);
    expect(recGetOther.status).toBe(403);
    expect(recGetOther.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects invalid profile inputs with 400 VALIDATION_ERROR', async () => {
    const badCand = await cand1Agent.put('/api/profiles/candidate/me').send({
      fullName: 'Valid Name',
      location: 'Delhi',
      summary: 'Too short',
      skills: [],
      portfolioUrl: 'not-a-valid-url',
    });
    expect(badCand.status).toBe(400);
    expect(badCand.body.error.code).toBe('VALIDATION_ERROR');

    const badRec = await rec1Agent.put('/api/profiles/recruiter/me').send({
      fullName: 'Valid Name',
      designation: '',
      linkedinUrl: 'ftp://invalid.com',
    });
    expect(badRec.status).toBe(400);
    expect(badRec.body.error.code).toBe('VALIDATION_ERROR');
  });
});
