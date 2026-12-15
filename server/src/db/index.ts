import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import { createDnsAwareSocket } from '../config/dns.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import * as schema from './schema.js';

export type HireFlowDb = NodePgDatabase<typeof schema>;

let pool: Pool | null = null;
let dbInstance: HireFlowDb | null = null;

function initPool(): Pool | null {
  if (!env.databaseUrl) {
    return null;
  }

  if (!pool) {
    const poolConfig: PoolConfig = {
      connectionString: env.databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      stream: createDnsAwareSocket,
    };
    pool = new Pool(poolConfig);

    pool.on('error', (err) => {
      console.error('[HireFlow DB] Unexpected idle client error:', err.message);
    });
  }

  return pool;
}

export function getDb(): HireFlowDb {
  if (!env.databaseUrl) {
    const reason = env.databaseUrlRawProvided
      ? 'DATABASE_URL in server/.env is not a valid postgres:// or postgresql:// URL.'
      : 'DATABASE_URL is not configured in server/.env.';
    throw new AppError(reason, 503, 'DATABASE_NOT_CONFIGURED');
  }

  if (!dbInstance) {
    const activePool = initPool();
    if (!activePool) {
      throw new AppError('Database pool could not be initialized.', 503, 'DATABASE_UNAVAILABLE');
    }
    dbInstance = drizzle(activePool, { schema });
  }

  return dbInstance;
}

export interface DatabaseHealth {
  status: 'connected' | 'unconfigured' | 'error';
  latencyMs?: number;
  message?: string;
}

export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  if (!env.databaseUrl) {
    return {
      status: 'unconfigured',
      message: env.databaseUrlRawProvided
        ? 'DATABASE_URL is invalid. Expected a postgres:// or postgresql:// connection string.'
        : 'DATABASE_URL is missing. Add it to server/.env to enable PostgreSQL connectivity.',
    };
  }

  const startedAt = Date.now();
  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    return {
      status: 'connected',
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown database connection error';
    return {
      status: 'error',
      latencyMs: Date.now() - startedAt,
      message,
    };
  }
}

export async function closeDatabase(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    dbInstance = null;
  }
}
