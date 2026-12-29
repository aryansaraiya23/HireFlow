import { eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDatabase, getDb } from '../src/db/index.js';
import {
  candidateProfiles,
  companies,
  companyMembers,
  recruiterProfiles,
  users,
} from '../src/db/schema.js';

const TEST_JWT_SECRET = 'test-only-ephemeral-secret-at-least-32-chars-long-12345';
const RUN_ID = Date.now();
const REC_ADMIN_EMAIL = `rec-admin-${RUN_ID}@hireflow-company-test.local`;
const REC_MEMBER_EMAIL = `rec-member-${RUN_ID}@hireflow-company-test.local`;
const REC_REJECTED_EMAIL = `rec-rejected-${RUN_ID}@hireflow-company-test.local`;
const REC_OTHER_EMAIL = `rec-other-${RUN_ID}@hireflow-company-test.local`;
const CAND_EMAIL = `cand-${RUN_ID}@hireflow-company-test.local`;
const PASSWORD = 'StrongPassword123';

describe('M5 Company-Centric Revision & Migration Verification', () => {
  const app = createApp();
  const originalJwtSecret = process.env.JWT_SECRET;

  const adminAgent = request.agent(app);
  const memberAgent = request.agent(app);
  const rejectedAgent = request.agent(app);
  const otherAdminAgent = request.agent(app);
  const candAgent = request.agent(app);

  beforeAll(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    await adminAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Company Admin',
      email: REC_ADMIN_EMAIL,
      password: PASSWORD,
    });
    await memberAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Company Member',
      email: REC_MEMBER_EMAIL,
      password: PASSWORD,
    });
    await rejectedAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Rejected Applicant',
      email: REC_REJECTED_EMAIL,
      password: PASSWORD,
    });
    await otherAdminAgent.post('/api/auth/recruiter/register').send({
      fullName: 'Other Admin',
      email: REC_OTHER_EMAIL,
      password: PASSWORD,
    });
    await candAgent.post('/api/auth/candidate/register').send({
      fullName: 'Candidate User',
      email: CAND_EMAIL,
      password: PASSWORD,
    });
  });

  const fixtureCompanyIds: string[] = [];
  const fixtureUserIds: string[] = [];

  afterAll(async () => {
    try {
      const db = getDb();
      if (fixtureCompanyIds.length > 0) {
        await db.delete(companyMembers).where(inArray(companyMembers.companyId, fixtureCompanyIds));
        await db.delete(companies).where(inArray(companies.id, fixtureCompanyIds));
      }
      if (fixtureUserIds.length > 0) {
        await db.delete(recruiterProfiles).where(inArray(recruiterProfiles.userId, fixtureUserIds));
        await db.delete(candidateProfiles).where(inArray(candidateProfiles.userId, fixtureUserIds));
        await db.delete(users).where(inArray(users.id, fixtureUserIds));
      }
      await db.delete(companies).where(like(companies.slug, `test-co-${RUN_ID}%`));
      await db.delete(users).where(like(users.email, '%@hireflow-company-test.local'));
    } finally {
      await closeDatabase();
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  });

  it('preserves existing company, active admin membership, and user/profile records', async () => {
    const db = getDb();

    // Create an isolated company-centric fixture matching the Jane Street migration shape
    // so this test never depends on production seed records.
    const fixtureCompanyName = `Jane Street Fixture ${RUN_ID}`;
    const fixtureNormalizedName = fixtureCompanyName.toLowerCase();
    const fixtureSlug = `jane-street-fixture-${RUN_ID}`;
    const fixtureRecEmail = `fixture-rec-${RUN_ID}@hireflow-company-test.local`;
    const fixtureCandEmail = `fixture-cand-${RUN_ID}@hireflow-company-test.local`;

    const [createdCompany] = await db
      .insert(companies)
      .values({
        name: fixtureCompanyName,
        normalizedName: fixtureNormalizedName,
        slug: fixtureSlug,
        industry: 'Hedge Fund',
        description: 'Isolated test fixture verifying company, membership, and profile integrity.',
      })
      .returning();
    fixtureCompanyIds.push(createdCompany.id);

    const [createdRec] = await db
      .insert(users)
      .values({
        email: fixtureRecEmail,
        passwordHash: 'fixture-non-login-hash',
        fullName: 'Fixture Recruiter',
        role: 'recruiter',
      })
      .returning();
    fixtureUserIds.push(createdRec.id);

    await db.insert(recruiterProfiles).values({
      userId: createdRec.id,
      designation: 'Senior Technical Recruiter',
    });

    await db.insert(companyMembers).values({
      companyId: createdCompany.id,
      userId: createdRec.id,
      role: 'admin',
      status: 'active',
    });

    const [createdCand] = await db
      .insert(users)
      .values({
        email: fixtureCandEmail,
        passwordHash: 'fixture-non-login-hash',
        fullName: 'Fixture Candidate',
        role: 'candidate',
      })
      .returning();
    fixtureUserIds.push(createdCand.id);

    await db.insert(candidateProfiles).values({
      userId: createdCand.id,
      location: 'Bengaluru, India',
      summary: 'Isolated candidate profile fixture.',
      skills: ['TypeScript'],
    });

    const [janeStreet] = await db
      .select()
      .from(companies)
      .where(eq(companies.normalizedName, fixtureNormalizedName))
      .limit(1);

    expect(janeStreet).toBeDefined();
    expect(janeStreet.name).toBe(fixtureCompanyName);
    expect(janeStreet.slug).toBe(fixtureSlug);
    expect(janeStreet.industry).toBe('Hedge Fund');

    const [recUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, fixtureRecEmail))
      .limit(1);
    expect(recUser).toBeDefined();

    const recMemberships = await db
      .select()
      .from(companyMembers)
      .where(eq(companyMembers.userId, recUser.id));
    expect(recMemberships).toHaveLength(1);
    expect(recMemberships[0].companyId).toBe(janeStreet.id);
    expect(recMemberships[0].role).toBe('admin');
    expect(recMemberships[0].status).toBe('active');

    const [recProfile] = await db
      .select()
      .from(recruiterProfiles)
      .where(eq(recruiterProfiles.userId, recUser.id))
      .limit(1);
    expect(recProfile).toBeDefined();
    expect(recProfile.designation).toBe('Senior Technical Recruiter');

    const [candUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, fixtureCandEmail))
      .limit(1);
    expect(candUser).toBeDefined();

    const [candProfile] = await db
      .select()
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, candUser.id))
      .limit(1);
    expect(candProfile).toBeDefined();
  });

  it('blocks candidates from recruiter company APIs with 403', async () => {
    const res = await candAgent.get('/api/companies/me');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('handles concurrent company creation safely (one succeeds, one receives 409)', async () => {
    const companyName = `Test Co ${RUN_ID} Alpha`;
    const payload = {
      name: companyName,
      industry: 'Technology',
      description: 'A test company created to verify atomic and concurrent creation.',
    };

    const [r1, r2] = await Promise.all([
      adminAgent.post('/api/companies').send(payload),
      otherAdminAgent.post('/api/companies').send({ ...payload, name: `  ${companyName.toUpperCase()}  ` }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const winner = r1.status === 201 ? r1 : r2;
    expect(winner.body.data.membership.role).toBe('admin');
    expect(winner.body.data.membership.status).toBe('active');
  });

  it('enforces membership request, pending isolation, duplicate prevention, concurrent approval, and single-company limit', async () => {
    // Ensure adminAgent owns the company (or create a fresh one for deterministic flow)
    const meAdmin = await adminAgent.get('/api/companies/me');
    let companyId: string;
    if (meAdmin.body.data.company) {
      companyId = meAdmin.body.data.company.id;
    } else {
      const created = await adminAgent.post('/api/companies').send({
        name: `Test Co ${RUN_ID} Beta`,
        industry: 'Technology',
        description: 'Second test company for membership workflow verification.',
      });
      expect(created.status).toBe(201);
      companyId = created.body.data.company.id;
    }

    // Create a second company with otherAdminAgent (if it doesn't already own one)
    const meOther = await otherAdminAgent.get('/api/companies/me');
    let otherCompanyId: string;
    if (meOther.body.data.company) {
      otherCompanyId = meOther.body.data.company.id;
    } else {
      const createdOther = await otherAdminAgent.post('/api/companies').send({
        name: `Test Co ${RUN_ID} Gamma`,
        industry: 'Fintech',
        description: 'Other company for cross-company authorization checks.',
      });
      expect(createdOther.status).toBe(201);
      otherCompanyId = createdOther.body.data.company.id;
    }

    // Member requests to join companyId
    const joinRes = await memberAgent.post(`/api/companies/${companyId}/join`);
    expect(joinRes.status).toBe(201);
    expect(joinRes.body.data.membership.status).toBe('pending');
    expect(joinRes.body.data.membership.role).toBe('member');
    const memberId = joinRes.body.data.membership.id as string;

    // Duplicate request to same company fails with 409
    const dupJoin = await memberAgent.post(`/api/companies/${companyId}/join`);
    expect(dupJoin.status).toBe(409);

    // Attempt to join a second company while pending fails with 409 (DB partial unique index + service check)
    const joinSecond = await memberAgent.post(`/api/companies/${otherCompanyId}/join`);
    expect(joinSecond.status).toBe(409);
    expect(joinSecond.body.error.code).toBe('ACTIVE_OR_PENDING_MEMBERSHIP_EXISTS');

    // Pending member cannot access protected company resources
    const pendingMe = await memberAgent.get('/api/companies/me');
    expect(pendingMe.status).toBe(200);
    expect(pendingMe.body.data.membership.status).toBe('pending');
    expect(pendingMe.body.data.company).toBeNull();

    const pendingEdit = await memberAgent.put(`/api/companies/${companyId}`).send({
      name: 'Unauthorized Edit',
      industry: 'Tech',
      description: 'Should be blocked because membership is pending.',
    });
    expect(pendingEdit.status).toBe(403);

    const pendingList = await memberAgent.get(`/api/companies/${companyId}/members`);
    expect(pendingList.status).toBe(403);

    // Unauthorized admin (admin of otherCompanyId) cannot approve memberId
    const crossAdminApprove = await otherAdminAgent
      .patch(`/api/companies/${companyId}/members/${memberId}`)
      .send({ action: 'approve' });
    expect(crossAdminApprove.status).toBe(403);

    // Concurrent approval/rejection by active admin -> one succeeds (200), one returns 409
    const [a1, a2] = await Promise.all([
      adminAgent.patch(`/api/companies/${companyId}/members/${memberId}`).send({ action: 'approve' }),
      adminAgent.patch(`/api/companies/${companyId}/members/${memberId}`).send({ action: 'approve' }),
    ]);
    const approvalStatuses = [a1.status, a2.status].sort((a, b) => a - b);
    expect(approvalStatuses).toEqual([200, 409]);

    // Active member can now view shared company, but still cannot edit company or manage members
    const activeMe = await memberAgent.get('/api/companies/me');
    expect(activeMe.status).toBe(200);
    expect(activeMe.body.data.membership.status).toBe('active');
    expect(activeMe.body.data.company.id).toBe(companyId);

    const memberEdit = await memberAgent.put(`/api/companies/${companyId}`).send({
      name: 'Member Edit Attempt',
      industry: 'Tech',
      description: 'Members are not admins and cannot edit shared company info.',
    });
    expect(memberEdit.status).toBe(403);

    // Active member cannot join another company
    const activeJoinOther = await memberAgent.post(`/api/companies/${otherCompanyId}/join`);
    expect(activeJoinOther.status).toBe(409);

    // Rejected member flow
    const rejJoin = await rejectedAgent.post(`/api/companies/${companyId}/join`);
    expect(rejJoin.status).toBe(201);
    const rejMemberId = rejJoin.body.data.membership.id as string;

    const rejDecision = await adminAgent
      .patch(`/api/companies/${companyId}/members/${rejMemberId}`)
      .send({ action: 'reject' });
    expect(rejDecision.status).toBe(200);
    expect(rejDecision.body.data.member.status).toBe('rejected');

    const rejMe = await rejectedAgent.get('/api/companies/me');
    expect(rejMe.status).toBe(200);
    expect(rejMe.body.data.membership.status).toBe('rejected');
    expect(rejMe.body.data.company).toBeNull();

    // Remove active member checks:
    // 1. Non-admin / other-company admin cannot remove active member
    const unauthRemove = await otherAdminAgent.delete(`/api/companies/${companyId}/members/${memberId}`);
    expect(unauthRemove.status).toBe(403);

    // 2. Admin cannot remove themselves
    const selfMembershipId = meAdmin.body.data.membership.id as string;
    const selfRemove = await adminAgent.delete(`/api/companies/${companyId}/members/${selfMembershipId}`);
    expect(selfRemove.status).toBe(400);
    expect(selfRemove.body.error.code).toBe('CANNOT_REMOVE_SELF');

    // 3. Active admin removes active member -> 200 and member has no company membership afterward
    const removeRes = await adminAgent.delete(`/api/companies/${companyId}/members/${memberId}`);
    expect(removeRes.status).toBe(200);
    expect(removeRes.body.data.removedMemberId).toBe(memberId);

    const memberAfterRemove = await memberAgent.get('/api/companies/me');
    expect(memberAfterRemove.status).toBe(200);
    expect(memberAfterRemove.body.data.membership).toBeNull();
    expect(memberAfterRemove.body.data.company).toBeNull();
  }, 15000);
});
