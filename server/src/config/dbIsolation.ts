export interface ParsedDatabaseIdentity {
  rawHost: string;
  normalizedHost: string;
  port: string;
  database: string;
}

/**
 * Normalizes a PostgreSQL hostname so Neon pooled and direct URLs pointing to the
 * same database branch resolve to the same endpoint identifier.
 *
 * Example:
 *   ep-cool-smoke-123456-pooler.us-east-2.aws.neon.tech
 *   -> ep-cool-smoke-123456.us-east-2.aws.neon.tech
 */
export function normalizeDatabaseHost(hostname: string): string {
  const cleaned = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!cleaned) return '';

  const labels = cleaned.split('.');
  if (labels[0]?.endsWith('-pooler')) {
    labels[0] = labels[0].slice(0, -'-pooler'.length);
  }
  return labels.join('.');
}

export function parseDatabaseIdentity(rawUrl: string): ParsedDatabaseIdentity {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Database URL is not a valid connection URL.');
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`Unsupported database protocol "${parsed.protocol}". Expected postgres:// or postgresql://.`);
  }

  const rawHost = parsed.hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!rawHost) {
    throw new Error('Database URL is missing a hostname.');
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).trim().toLowerCase();
  if (!database) {
    throw new Error('Database URL is missing a database name.');
  }

  return {
    rawHost,
    normalizedHost: normalizeDatabaseHost(rawHost),
    port: parsed.port || '5432',
    database,
  };
}

/**
 * Fails closed unless TEST_DATABASE_URL is explicitly configured, valid, and resolves
 * to a different database host+name than DATABASE_URL (accounting for Neon pooled vs direct hosts).
 * Never falls back to DATABASE_URL.
 */
export function assertTestDatabaseIsIsolated(
  testUrlRaw: string | undefined,
  productionUrlRaw: string | undefined,
): { testUrl: string; identity: ParsedDatabaseIdentity } {
  const testUrl = testUrlRaw?.trim() ?? '';
  if (!testUrl) {
    throw new Error(
      'Database isolation guard: TEST_DATABASE_URL is not set. ' +
        'Database-writing tests refuse to run without an isolated test database ' +
        'and will never fall back to DATABASE_URL.',
    );
  }

  let testIdentity: ParsedDatabaseIdentity;
  try {
    testIdentity = parseDatabaseIdentity(testUrl);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid URL';
    throw new Error(`Database isolation guard: invalid TEST_DATABASE_URL (${detail}).`);
  }

  const prodUrl = productionUrlRaw?.trim() ?? '';
  if (!prodUrl) {
    throw new Error(
      'Database isolation guard: DATABASE_URL is not set, so production database identity ' +
        'cannot be verified. Refusing to run database-writing tests (fail-closed).',
    );
  }

  let prodIdentity: ParsedDatabaseIdentity;
  try {
    prodIdentity = parseDatabaseIdentity(prodUrl);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid URL';
    throw new Error(
      `Database isolation guard: invalid DATABASE_URL (${detail}). ` +
        'Production database identity cannot be verified; refusing to run database-writing tests (fail-closed).',
    );
  }

  if (
    testIdentity.normalizedHost === prodIdentity.normalizedHost &&
    testIdentity.database === prodIdentity.database
  ) {
    throw new Error(
      'Database isolation guard: TEST_DATABASE_URL resolves to the same database as DATABASE_URL ' +
        `(normalized host "${testIdentity.normalizedHost}", database "${testIdentity.database}"). ` +
        'Refusing to run database-writing tests against the production database.',
    );
  }

  return { testUrl, identity: testIdentity };
}
