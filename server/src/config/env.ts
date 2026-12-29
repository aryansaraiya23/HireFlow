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

const INSECURE_JWT_PLACEHOLDERS = new Set([
  'secret',
  'jwt_secret',
  'changeme',
  'your-secret',
  'your_secret_here',
  'replace-with-strong-secret',
]);

export function validateJwtSecret(raw: string | undefined): string {
  const secret = raw?.trim() ?? '';
  if (!secret) {
    throw new Error(
      'Startup failed: JWT_SECRET is missing in server/.env. Set a strong random secret (at least 32 characters).',
    );
  }
  if (secret.length < 32) {
    throw new Error(
      'Startup failed: JWT_SECRET is insecure (must be at least 32 characters).',
    );
  }
  if (INSECURE_JWT_PLACEHOLDERS.has(secret.toLowerCase())) {
    throw new Error(
      'Startup failed: JWT_SECRET uses a known placeholder value. Generate a unique random secret.',
    );
  }
  return secret;
}

export interface EnvConfig {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  clientOrigin: string;
  databaseUrl: string | null;
  databaseUrlRawProvided: boolean;
  jwtExpiresIn: string;
  geminiApiKey: string | null;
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
  jwtExpiresIn: process.env.JWT_EXPIRES_IN?.trim() || '1d',
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
};

export const DEFAULT_GEMINI_RESUME_MODEL = 'gemini-3.5-flash-lite';

export function getGeminiApiKey(): string | null {
  return process.env.GEMINI_API_KEY?.trim() || null;
}

export function getGeminiResumeModel(): string {
  return process.env.GEMINI_RESUME_MODEL?.trim() || DEFAULT_GEMINI_RESUME_MODEL;
}

export function getJwtSecret(): string {
  return validateJwtSecret(process.env.JWT_SECRET);
}
