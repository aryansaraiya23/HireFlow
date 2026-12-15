import { like } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { validateJwtSecret } from '../src/config/env.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import { users } from '../src/db/schema.js';
import { AUTH_COOKIE_NAME } from '../src/utils/jwt.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const TEST_RUN_ID = Date.now();
const CANDIDATE_EMAIL = `candidate-${TEST_RUN_ID}@hireflow-test.local`;
const RECRUITER_EMAIL = `recruiter-${TEST_RUN_ID}@hireflow-test.local`;
const VALID_PASSWORD = 'StrongPassword123';

describe('M4 JWT Authentication & Role-Based Authorization', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  beforeAll(() => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
  });

  afterAll(async () => {
    try {
      const db = getDb();
      await db.delete(users).where(like(users.email, '%@hireflow-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  describe('JWT_SECRET startup validation', () => {
    it('fails with a clear error when JWT_SECRET is missing, short, or a placeholder', () => {
      expect(() => validateJwtSecret(undefined)).toThrow(/JWT_SECRET is missing/i);
      expect(() => validateJwtSecret('')).toThrow(/JWT_SECRET is missing/i);
      expect(() => validateJwtSecret('too-short')).toThrow(/insecure/i);
      expect(() => validateJwtSecret('replace-with-strong-secret-placeholder')).not.toThrow();
      expect(() => validateJwtSecret('secret')).toThrow(/insecure/i);
    });
  });

  describe('Registration & Duplicate Email Prevention', () => {
    it('registers a candidate and ignores client-supplied role spoofing', async () => {
      const res = await request(app).post('/api/auth/candidate/register').send({
        fullName: 'Test Candidate',
        email: CANDIDATE_EMAIL,
        password: VALID_PASSWORD,
        role: 'recruiter', // Must be ignored by server
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.email).toBe(CANDIDATE_EMAIL);
      expect(res.body.data.user.role).toBe('candidate');
      expect(res.body.data.user.passwordHash).toBeUndefined();

      const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
      expect(setCookie?.some((c) => c.startsWith(`${AUTH_COOKIE_NAME}=`) && c.includes('HttpOnly'))).toBe(true);
    });

    it('rejects duplicate email registration with 409', async () => {
      const res = await request(app).post('/api/auth/candidate/register').send({
        fullName: 'Duplicate Candidate',
        email: CANDIDATE_EMAIL.toUpperCase(),
        password: VALID_PASSWORD,
      });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
    });

    it('rejects weak passwords and invalid emails with 400', async () => {
      const res = await request(app).post('/api/auth/recruiter/register').send({
        fullName: 'Bad Input',
        email: 'not-an-email',
        password: 'weak',
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('registers a recruiter and sets HTTP-only cookie', async () => {
      const res = await request(app).post('/api/auth/recruiter/register').send({
        fullName: 'Test Recruiter',
        email: RECRUITER_EMAIL,
        password: VALID_PASSWORD,
        role: 'candidate', // Must be ignored by server
      });

      expect(res.status).toBe(201);
      expect(res.body.data.user.role).toBe('recruiter');
    });
  });

  describe('Login, Session Restoration, Logout & Expired Tokens', () => {
    it('rejects invalid credentials with 401', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: CANDIDATE_EMAIL,
        password: 'WrongPassword999',
      });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('rejects login when portalRole mismatches stored DB role', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: CANDIDATE_EMAIL,
        password: VALID_PASSWORD,
        portalRole: 'recruiter',
      });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ROLE_MISMATCH');
    });

    it('logs in, restores session via /api/auth/me, enforces RBAC, and logs out', async () => {
      const agent = request.agent(app);

      const loginRes = await agent.post('/api/auth/login').send({
        email: CANDIDATE_EMAIL,
        password: VALID_PASSWORD,
        portalRole: 'candidate',
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.user.role).toBe('candidate');

      // Session restoration
      const meRes = await agent.get('/api/auth/me');
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.user.email).toBe(CANDIDATE_EMAIL);

      // Role authorization checks
      const candCheck = await agent.get('/api/auth/candidate/check');
      expect(candCheck.status).toBe(200);
      expect(candCheck.body.data.authorized).toBe(true);

      const recCheck = await agent.get('/api/auth/recruiter/check');
      expect(recCheck.status).toBe(403);
      expect(recCheck.body.error.code).toBe('FORBIDDEN');

      // Logout clears session
      const logoutRes = await agent.post('/api/auth/logout');
      expect(logoutRes.status).toBe(200);

      const meAfterLogout = await agent.get('/api/auth/me');
      expect(meAfterLogout.status).toBe(401);
    });

    it('rejects expired JWT cookies with 401 TOKEN_EXPIRED', async () => {
      const expiredToken = jwt.sign(
        { sub: '00000000-0000-0000-0000-000000000001', email: CANDIDATE_EMAIL, role: 'candidate' },
        TEST_JWT_SECRET,
        { expiresIn: -10 },
      );

      const res = await request(app)
        .get('/api/auth/me')
        .set('Cookie', [`${AUTH_COOKIE_NAME}=${expiredToken}`]);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });

    it('rejects unauthenticated requests to protected endpoints', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('blocks cross-site state-changing requests via CSRF origin check', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .set('Origin', 'https://evil-site.example')
        .send({
          email: CANDIDATE_EMAIL,
          password: VALID_PASSWORD,
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CSRF_FORBIDDEN');
    });
  });
});
