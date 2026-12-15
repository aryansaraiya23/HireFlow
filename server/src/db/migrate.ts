import '../config/dns.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { closeDatabase, getDb } from './index.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(currentDir, '../../drizzle');

async function runMigrations(): Promise<void> {
  const db = getDb();
  console.log(`[HireFlow DB] Applying migrations from ${migrationsFolder}...`);
  await migrate(db, { migrationsFolder });
  console.log('[HireFlow DB] Migrations applied successfully.');
}

runMigrations()
  .catch((err) => {
    console.error('[HireFlow DB] Migration failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
