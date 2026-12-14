import dotenv from 'dotenv';

dotenv.config();

const parsePort = (raw: string | undefined, fallback: number): number => {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT value: "${raw}"`);
  }
  return parsed;
};

export interface EnvConfig {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  clientOrigin: string;
}

const rawNodeEnv = process.env.NODE_ENV ?? 'development';
const nodeEnv: EnvConfig['nodeEnv'] =
  rawNodeEnv === 'production' || rawNodeEnv === 'test' ? rawNodeEnv : 'development';

export const env: EnvConfig = {
  port: parsePort(process.env.PORT, 5000),
  nodeEnv,
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
};
