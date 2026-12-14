import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp();

const server = app.listen(env.port, () => {
  console.log(`[HireFlow API] Listening on http://localhost:${env.port} (${env.nodeEnv})`);
});

const shutdown = (signal: string) => {
  console.log(`[HireFlow API] Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
