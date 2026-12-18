import type { CookieOptions } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env, getJwtSecret } from '../config/env.js';
import type { UserRole } from '../db/schema.js';

export const AUTH_COOKIE_NAME = 'hireflow_token';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  tv: number;
}

export function signAccessToken(payload: AuthTokenPayload): string {
  const secret = getJwtSecret();
  const options: SignOptions = {
    expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'],
  };
  return jwt.sign(payload, secret, options);
}

export function verifyAccessToken(token: string): AuthTokenPayload {
  const secret = getJwtSecret();
  const decoded = jwt.verify(token, secret);
  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.email !== 'string' ||
    (decoded.role !== 'candidate' && decoded.role !== 'recruiter') ||
    typeof decoded.tv !== 'number'
  ) {
    throw new jwt.JsonWebTokenError('Malformed token payload');
  }
  return {
    sub: decoded.sub,
    email: decoded.email,
    role: decoded.role,
    tv: decoded.tv,
  };
}

export function getAuthCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.nodeEnv === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
  };
}

export function getClearAuthCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.nodeEnv === 'production',
    sameSite: 'lax',
    path: '/',
  };
}
