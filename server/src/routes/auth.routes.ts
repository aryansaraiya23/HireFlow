import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { users, type UserRole, type UserRow } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  getClearAuthCookieOptions,
  signAccessToken,
} from '../utils/jwt.js';

export const authRouter = Router();

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Enter a valid email address.').max(255),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128)
    .regex(/[A-Z]/, 'Password must include at least one uppercase letter.')
    .regex(/[a-z]/, 'Password must include at least one lowercase letter.')
    .regex(/[0-9]/, 'Password must include at least one number.'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
  portalRole: z.enum(['candidate', 'recruiter']).optional(),
});

function serializeUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    createdAt: user.createdAt,
  };
}

function issueSessionCookie(res: Response, user: UserRow): void {
  const token = signAccessToken({
    sub: user.id,
    email: user.email,
    role: user.role,
  });
  res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());
}

function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code === '23505' || record.cause?.code === '23505';
}

function createRegisterHandler(assignedRole: UserRole) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid registration input.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const normalizedEmail = parsed.data.email.toLowerCase();
      const db = getDb();

      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (existing.length > 0) {
        throw new AppError(
          'An account with this email already exists.',
          409,
          'EMAIL_ALREADY_EXISTS',
        );
      }

      const passwordHash = await argon2.hash(parsed.data.password, {
        type: argon2.argon2id,
      });

      const [createdUser] = await db
        .insert(users)
        .values({
          email: normalizedEmail,
          passwordHash,
          fullName: parsed.data.fullName,
          role: assignedRole,
        })
        .returning();

      issueSessionCookie(res, createdUser);

      res.status(201).json({
        success: true,
        data: {
          user: serializeUser(createdUser),
        },
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        next(
          new AppError(
            'An account with this email already exists.',
            409,
            'EMAIL_ALREADY_EXISTS',
          ),
        );
        return;
      }
      next(err);
    }
  };
}

// Role is strictly bound to the endpoint on the server; client-supplied roles are ignored.
authRouter.post('/candidate/register', createRegisterHandler('candidate'));
authRouter.post('/recruiter/register', createRegisterHandler('recruiter'));

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid login input.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const db = getDb();

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!user) {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    const passwordValid = await argon2.verify(user.passwordHash, parsed.data.password);
    if (!passwordValid) {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    if (parsed.data.portalRole && parsed.data.portalRole !== user.role) {
      throw new AppError(
        `This account is registered as a ${user.role}. Please sign in through the ${user.role} portal.`,
        403,
        'ROLE_MISMATCH',
      );
    }

    issueSessionCookie(res, user);

    res.status(200).json({
      success: true,
      data: {
        user: serializeUser(user),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, getClearAuthCookieOptions());
  res.status(200).json({
    success: true,
    data: {
      message: 'Signed out successfully.',
    },
  });
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const db = getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.user!.userId))
      .limit(1);

    if (!user) {
      res.clearCookie(AUTH_COOKIE_NAME, getClearAuthCookieOptions());
      throw new AppError('Authenticated user no longer exists.', 401, 'UNAUTHORIZED');
    }

    res.status(200).json({
      success: true,
      data: {
        user: serializeUser(user),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Role-based authorization verification endpoints
authRouter.get('/candidate/check', requireAuth, requireRole('candidate'), (req, res) => {
  res.status(200).json({
    success: true,
    data: {
      authorized: true,
      role: req.user!.role,
    },
  });
});

authRouter.get('/recruiter/check', requireAuth, requireRole('recruiter'), (req, res) => {
  res.status(200).json({
    success: true,
    data: {
      authorized: true,
      role: req.user!.role,
    },
  });
});
