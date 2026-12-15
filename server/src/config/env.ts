import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const serverEnvPath = path.resolve(currentDir, '../../.env');

// Load server/.env regardless of whether the process is launched from root or server/
dotenv.config({ path: serverEnvPath });
dotenv.config();

const parsePort = (raw: string | undefined, fallback: number): number => {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT value: "${raw}"`);
  }
  return parsed;
};

const parseDatabaseUrl = (raw: string | undefined): string | null => {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
};

export interface EnvConfig {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  clientOrigin: string;
  databaseUrl: string | null;
  databaseUrlRawProvided: boolean;
}

const rawNodeEnv = process.env.NODE_ENV ?? 'development';
const nodeEnv: EnvConfig['nodeEnv'] =
  rawNodeEnv === 'production' || rawNodeEnv === 'test' ? rawNodeEnv : 'development';

export const env: EnvConfig = {
  port: parsePort(process.env.PORT, 5000),
  nodeEnv,
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  databaseUrl: parseDatabaseUrl(process.env.DATABASE_URL),
  databaseUrlRawProvided: Boolean(process.env.DATABASE_URL?.trim()),
};
