import './config/dns.js';
import http from 'node:http';
import { createApp } from './app.js';
import { env, getJwtSecret } from './config/env.js';
import { closeDatabase } from './db/index.js';
import { closeSocketServer, initSocketServer } from './socket.js';

// Fail safely at startup if JWT_SECRET is missing or insecure
try {
  getJwtSecret();
} catch (err) {
  console.error(`[HireFlow API] ${err instanceof Error ? err.message : 'Invalid JWT configuration.'}`);
  process.exit(1);
}

const app = createApp();
const httpServer = http.createServer(app);
initSocketServer(httpServer);

httpServer.listen(env.port, () => {
  const dbState = env.databaseUrl
    ? 'DATABASE_URL configured'
    : 'DATABASE_URL not configured (running without DB)';
  console.log(
    `[HireFlow API] Listening on http://localhost:${env.port} (${env.nodeEnv}) · ${dbState}`,
  );
});

const shutdown = (signal: string) => {
  console.log(`[HireFlow API] Received ${signal}, shutting down gracefully...`);
  void closeSocketServer().finally(() => {
    httpServer.close(async () => {
      try {
        await closeDatabase();
      } catch (err) {
        console.error('[HireFlow API] Error closing database pool:', err);
      } finally {
        process.exit(0);
      }
    });
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
