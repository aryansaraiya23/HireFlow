import type { NextFunction, Request, Response } from 'express';
import { AppError } from './errorHandler.js';

interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  message: string;
}

/**
 * Lightweight in-memory per-user sliding-window rate limiter.
 * Suitable for single-instance deployments (e.g. Render free tier).
 */
export function createUserRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const userId = req.user?.userId ?? req.ip ?? 'anonymous';
    const key = `${options.keyPrefix}:${userId}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;

    const existing = buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= options.maxRequests) {
      const oldestActive = active[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestActive + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(new AppError(options.message, 429, 'RATE_LIMITED'));
      return;
    }

    active.push(now);
    buckets.set(key, active);

    // Opportunistic cleanup so stale keys do not accumulate unboundedly
    if (buckets.size > 500) {
      for (const [k, timestamps] of buckets) {
        const fresh = timestamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          buckets.delete(k);
        } else {
          buckets.set(k, fresh);
        }
      }
    }

    next();
  };
}
