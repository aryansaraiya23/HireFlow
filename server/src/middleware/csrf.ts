import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractOrigin(urlValue: string): string | null {
  try {
    return new URL(urlValue).origin;
  } catch {
    return null;
  }
}

/**
 * Verifies that state-changing requests originate from the configured client origin
 * when an Origin or Referer header is present, defending against cross-site CSRF.
 */
export function csrfOriginCheck(req: Request, _res: Response, next: NextFunction): void {
  if (!STATE_CHANGING_METHODS.has(req.method)) {
    next();
    return;
  }

  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;

  if (!originHeader && !refererHeader) {
    next();
    return;
  }

  const requestOrigin = originHeader
    ? extractOrigin(originHeader)
    : refererHeader
      ? extractOrigin(refererHeader)
      : null;

  const allowedOrigin = extractOrigin(env.clientOrigin);

  if (!requestOrigin || !allowedOrigin || requestOrigin !== allowedOrigin) {
    next(new AppError('Cross-site request blocked by CSRF protection.', 403, 'CSRF_FORBIDDEN'));
    return;
  }

  next();
}
