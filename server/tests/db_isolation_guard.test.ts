import { describe, expect, it } from 'vitest';
import {
  assertTestDatabaseIsIsolated,
  normalizeDatabaseHost,
} from '../src/config/dbIsolation.js';

describe('Database isolation guard', () => {
  it('normalizes Neon pooled and direct endpoint hosts identically', () => {
    expect(
      normalizeDatabaseHost('ep-cool-smoke-123456-pooler.us-east-2.aws.neon.tech'),
    ).toBe('ep-cool-smoke-123456.us-east-2.aws.neon.tech');
    expect(
      normalizeDatabaseHost('EP-COOL-SMOKE-123456.US-EAST-2.AWS.NEON.TECH.'),
    ).toBe('ep-cool-smoke-123456.us-east-2.aws.neon.tech');
  });

  it('fails closed when TEST_DATABASE_URL is missing or invalid', () => {
    expect(() => assertTestDatabaseIsIsolated(undefined, 'postgresql://u:p@ep-prod.neon.tech/neondb')).toThrow(
      /TEST_DATABASE_URL is not set/i,
    );
    expect(() => assertTestDatabaseIsIsolated('   ', 'postgresql://u:p@ep-prod.neon.tech/neondb')).toThrow(
      /TEST_DATABASE_URL is not set/i,
    );
    expect(() => assertTestDatabaseIsIsolated('not-a-url', 'postgresql://u:p@ep-prod.neon.tech/neondb')).toThrow(
      /invalid TEST_DATABASE_URL/i,
    );
    expect(() => assertTestDatabaseIsIsolated('mysql://u:p@host/db', 'postgresql://u:p@ep-prod.neon.tech/neondb')).toThrow(
      /Unsupported database protocol/i,
    );
  });

  it('fails closed when DATABASE_URL is missing or invalid so production identity cannot be bypassed', () => {
    const validTestUrl = 'postgresql://user:pass@ep-test-999-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';
    expect(() => assertTestDatabaseIsIsolated(validTestUrl, undefined)).toThrow(
      /DATABASE_URL is not set/i,
    );
    expect(() => assertTestDatabaseIsIsolated(validTestUrl, '   ')).toThrow(
      /DATABASE_URL is not set/i,
    );
    expect(() => assertTestDatabaseIsIsolated(validTestUrl, 'not-a-valid-url')).toThrow(
      /invalid DATABASE_URL/i,
    );
    expect(() => assertTestDatabaseIsIsolated(validTestUrl, 'mysql://u:p@host/db')).toThrow(
      /invalid DATABASE_URL/i,
    );
  });

  it('refuses to run when TEST_DATABASE_URL resolves to the same Neon host+db (direct or pooled)', () => {
    const prodDirect = 'postgresql://user:pass@ep-prod-123.us-east-2.aws.neon.tech/neondb?sslmode=require';
    const prodPooled = 'postgresql://other:pass@ep-prod-123-pooler.us-east-2.aws.neon.tech/neondb?sslmode=verify-full';

    expect(() => assertTestDatabaseIsIsolated(prodDirect, prodDirect)).toThrow(/same database/i);
    expect(() => assertTestDatabaseIsIsolated(prodPooled, prodDirect)).toThrow(/same database/i);
    expect(() => assertTestDatabaseIsIsolated(prodDirect, prodPooled)).toThrow(/same database/i);
    // Even different query parameters or port on same normalized endpoint + db must be rejected
    expect(() =>
      assertTestDatabaseIsIsolated(
        'postgresql://user:pass@ep-prod-123-pooler.us-east-2.aws.neon.tech:6432/NEONDB',
        prodDirect,
      ),
    ).toThrow(/same database/i);
  });

  it('allows a distinct Neon test branch or distinct database name on the same host', () => {
    const prod = 'postgresql://user:pass@ep-prod-123-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';
    const testBranch = 'postgresql://user:pass@ep-test-999-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';
    const sameHostOtherDb = 'postgresql://user:pass@ep-prod-123.us-east-2.aws.neon.tech/hireflow_test?sslmode=require';

    expect(assertTestDatabaseIsIsolated(testBranch, prod).identity.normalizedHost).toBe(
      'ep-test-999.us-east-2.aws.neon.tech',
    );
    expect(assertTestDatabaseIsIsolated(sameHostOtherDb, prod).identity.database).toBe(
      'hireflow_test',
    );
  });
});
