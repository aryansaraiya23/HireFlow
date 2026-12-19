import argon2 from 'argon2';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  applications,
  candidateProfiles,
  companies,
  companyMembers,
  conversationParticipants,
  conversations,
  jobs,
  recruiterProfiles,
  users,
  type UserRole,
  type UserRow,
} from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { disconnectUserSockets, evictConversationRooms } from '../socket.js';
import {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  getClearAuthCookieOptions,
  signAccessToken,
  signSocketToken,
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
    tv: user.tokenVersion,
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

    if (!user || user.deletedAt !== null) {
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

// Short-lived (60s) signed token for Socket.IO handshake (never exposes the HTTP-only REST cookie)
authRouter.post('/socket-token', requireAuth, (req, res) => {
  const token = signSocketToken({
    sub: req.user!.userId,
    role: req.user!.role,
    tv: req.user!.tokenVersion,
  });
  res.status(200).json({
    success: true,
    data: {
      token,
      expiresInSeconds: 60,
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

const deleteAccountSchema = z.object({
  confirmation: z.literal('DELETE', {
    message: 'Type DELETE to confirm account deletion.',
  }),
  password: z.string().min(1, 'Current password is required.'),
  transferAdminToUserId: z.string().uuid('Invalid admin transfer target.').optional(),
});

// Check whether the authenticated user needs to transfer company admin ownership before deletion
authRouter.get('/account/deletion-status', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.userId;
    const db = getDb();

    if (req.user!.role !== 'recruiter') {
      res.status(200).json({
        success: true,
        data: {
          requiresAdminTransfer: false,
          companyName: null,
          eligibleAdmins: [],
        },
      });
      return;
    }

    const [activeAdminMembership] = await db
      .select({
        companyId: companyMembers.companyId,
        companyName: companies.name,
      })
      .from(companyMembers)
      .innerJoin(companies, eq(companyMembers.companyId, companies.id))
      .where(
        and(
          eq(companyMembers.userId, userId),
          eq(companyMembers.role, 'admin'),
          eq(companyMembers.status, 'active'),
        ),
      )
      .limit(1);

    if (!activeAdminMembership) {
      res.status(200).json({
        success: true,
        data: {
          requiresAdminTransfer: false,
          companyName: null,
          eligibleAdmins: [],
        },
      });
      return;
    }

    const otherActiveMembers = await db
      .select({
        userId: companyMembers.userId,
        role: companyMembers.role,
        fullName: users.fullName,
        email: users.email,
        designation: recruiterProfiles.designation,
      })
      .from(companyMembers)
      .innerJoin(users, eq(companyMembers.userId, users.id))
      .leftJoin(recruiterProfiles, eq(users.id, recruiterProfiles.userId))
      .where(
        and(
          eq(companyMembers.companyId, activeAdminMembership.companyId),
          eq(companyMembers.status, 'active'),
          ne(companyMembers.userId, userId),
        ),
      );

    const hasOtherActiveAdmin = otherActiveMembers.some((m) => m.role === 'admin');
    const requiresAdminTransfer = !hasOtherActiveAdmin && otherActiveMembers.length > 0;

    res.status(200).json({
      success: true,
      data: {
        requiresAdminTransfer,
        companyName: activeAdminMembership.companyName,
        eligibleAdmins: requiresAdminTransfer ? otherActiveMembers : [],
      },
    });
  } catch (err) {
    next(err);
  }
});

// Transactional, history-preserving account soft-deletion
authRouter.delete('/account', requireAuth, async (req, res, next) => {
  try {
    const parsed = deleteAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid account deletion request.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const { password, transferAdminToUserId } = parsed.data;
    const userId = req.user!.userId;
    const db = getDb();

    const deletedConversationIds = await db.transaction(async (tx) => {
      const removedConvIds = new Set<string>();
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for('update');

      if (!user || user.deletedAt !== null) {
        throw new AppError('Account not found or already deleted.', 401, 'UNAUTHORIZED');
      }

      const passwordValid = await argon2.verify(user.passwordHash, password);
      if (!passwordValid) {
        throw new AppError('Incorrect password.', 401, 'INVALID_CREDENTIALS');
      }

      if (user.role === 'candidate') {
        // Delete conversations the candidate participated in, applications, and profile
        const candConvs = await tx
          .select({ conversationId: conversationParticipants.conversationId })
          .from(conversationParticipants)
          .where(eq(conversationParticipants.userId, userId));
        const convIds = candConvs.map((c) => c.conversationId);
        for (const cid of convIds) removedConvIds.add(cid);
        if (convIds.length > 0) {
          await tx.delete(conversations).where(inArray(conversations.id, convIds));
        }
        await tx.delete(applications).where(eq(applications.candidateUserId, userId));
        await tx.delete(candidateProfiles).where(eq(candidateProfiles.userId, userId));
      } else if (user.role === 'recruiter') {
        const [activeMembership] = await tx
          .select({
            id: companyMembers.id,
            companyId: companyMembers.companyId,
            role: companyMembers.role,
          })
          .from(companyMembers)
          .where(and(eq(companyMembers.userId, userId), eq(companyMembers.status, 'active')))
          .limit(1);

        if (activeMembership) {
          const otherActiveMembers = await tx
            .select({
              id: companyMembers.id,
              userId: companyMembers.userId,
              role: companyMembers.role,
            })
            .from(companyMembers)
            .where(
              and(
                eq(companyMembers.companyId, activeMembership.companyId),
                eq(companyMembers.status, 'active'),
                ne(companyMembers.userId, userId),
              ),
            );

          if (otherActiveMembers.length > 0) {
            const hasOtherAdmin = otherActiveMembers.some((m) => m.role === 'admin');
            if (activeMembership.role === 'admin' && !hasOtherAdmin) {
              if (!transferAdminToUserId) {
                throw new AppError(
                  'You are the last active admin. Transfer admin ownership to another active member before deleting your account.',
                  409,
                  'ADMIN_TRANSFER_REQUIRED',
                );
              }

              const targetMember = otherActiveMembers.find(
                (m) => m.userId === transferAdminToUserId,
              );
              if (!targetMember) {
                throw new AppError(
                  'Selected user is not an active member of your company.',
                  400,
                  'INVALID_TRANSFER_TARGET',
                );
              }

              await tx
                .update(companyMembers)
                .set({ role: 'admin', updatedAt: new Date() })
                .where(eq(companyMembers.id, targetMember.id));
            }
          } else {
            // Sole active recruiter/admin: permanently delete company, all its jobs, conversations, and applications
            const companyConvs = await tx
              .select({ id: conversations.id })
              .from(conversations)
              .where(eq(conversations.companyId, activeMembership.companyId));
            for (const c of companyConvs) removedConvIds.add(c.id);

            const companyJobs = await tx
              .select({ id: jobs.id })
              .from(jobs)
              .where(eq(jobs.companyId, activeMembership.companyId));
            const jobIds = companyJobs.map((j) => j.id);

            if (jobIds.length > 0) {
              await tx.delete(applications).where(inArray(applications.jobId, jobIds));
              await tx.delete(jobs).where(eq(jobs.companyId, activeMembership.companyId));
            }

            await tx
              .delete(companyMembers)
              .where(eq(companyMembers.companyId, activeMembership.companyId));
            await tx.delete(companies).where(eq(companies.id, activeMembership.companyId));
          }
        }

        // Also clean up any conversations the recruiter participated in
        const recConvs = await tx
          .select({ conversationId: conversationParticipants.conversationId })
          .from(conversationParticipants)
          .where(eq(conversationParticipants.userId, userId));
        const recConvIds = recConvs.map((c) => c.conversationId);
        for (const cid of recConvIds) removedConvIds.add(cid);
        if (recConvIds.length > 0) {
          await tx.delete(conversations).where(inArray(conversations.id, recConvIds));
        }

        // Remove any remaining memberships (e.g. pending/rejected) & personal recruiter profile
        await tx.delete(companyMembers).where(eq(companyMembers.userId, userId));
        await tx.delete(recruiterProfiles).where(eq(recruiterProfiles.userId, userId));
        await tx
          .update(jobs)
          .set({ createdByUserId: null })
          .where(eq(jobs.createdByUserId, userId));
      }

      // Permanently hard-delete the user row
      await tx.delete(users).where(eq(users.id, userId));
      return Array.from(removedConvIds);
    });

    await disconnectUserSockets(userId);
    evictConversationRooms(deletedConversationIds);
    res.clearCookie(AUTH_COOKIE_NAME, getClearAuthCookieOptions());
    res.status(200).json({
      success: true,
      data: {
        deleted: true,
      },
    });
  } catch (err) {
    next(err);
  }
});
