import { Router } from 'express';
import { env } from '../config/env.js';
import { checkDatabaseHealth } from '../db/index.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const database = await checkDatabaseHealth();

  res.status(200).json({
    success: true,
    data: {
      status: database.status === 'connected' ? 'ok' : 'degraded',
      service: 'hireflow-api',
      environment: env.nodeEnv,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database,
    },
  });
});

healthRouter.get('/db', async (_req, res) => {
  const database = await checkDatabaseHealth();

  if (database.status !== 'connected') {
    const code =
      database.status === 'unconfigured' ? 'DATABASE_NOT_CONFIGURED' : 'DATABASE_UNAVAILABLE';

    res.status(503).json({
      success: false,
      error: {
        code,
        message: database.message ?? 'PostgreSQL database is unavailable.',
      },
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: {
      status: 'connected',
      latencyMs: database.latencyMs,
      timestamp: new Date().toISOString(),
    },
  });
});
