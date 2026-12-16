import { eq } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  candidateProfiles,
  recruiterProfiles,
  users,
  type CandidateProfileRow,
  type RecruiterProfileRow,
  type UserRow,
} from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

export const profilesRouter = Router();

const optionalUrlSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((val) => (val && val.length > 0 ? val : null))
  .refine(
    (val) => {
      if (val === null) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Enter a valid URL starting with http:// or https://.' },
  );

const optionalPhoneSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((val) => (val && val.length > 0 ? val : null))
  .refine((val) => val === null || /^[+]?[\d\s\-()]{7,20}$/.test(val), {
    message: 'Enter a valid phone number (7–20 digits/characters).',
  });

const educationEntrySchema = z.object({
  institution: z.string().trim().min(2, 'Institution name is required.').max(150),
  degree: z.string().trim().min(2, 'Degree is required.').max(120),
  fieldOfStudy: z.string().trim().max(120).optional().default(''),
  startYear: z.string().trim().min(4, 'Start year is required.').max(10),
  endYear: z.string().trim().max(10).optional().default(''),
});

const experienceEntrySchema = z.object({
  company: z.string().trim().min(2, 'Company name is required.').max(150),
  title: z.string().trim().min(2, 'Job title is required.').max(120),
  startDate: z.string().trim().min(4, 'Start date is required.').max(20),
  endDate: z.string().trim().max(20).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
});

const candidateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  phone: optionalPhoneSchema,
  location: z.string().trim().min(2, 'Location is required.').max(120),
  summary: z
    .string()
    .trim()
    .min(10, 'Professional summary must be at least 10 characters.')
    .max(2000),
  skills: z
    .array(z.string().trim().min(1).max(60))
    .transform((items) => Array.from(new Set(items.map((item) => item.trim()).filter(Boolean))))
    .refine((items) => items.length >= 1, { message: 'Add at least one skill.' })
    .refine((items) => items.length <= 50, { message: 'Maximum 50 skills allowed.' }),
  education: z.array(educationEntrySchema).max(20).default([]),
  experience: z.array(experienceEntrySchema).max(20).default([]),
  resumeUrl: optionalUrlSchema,
  portfolioUrl: optionalUrlSchema,
  linkedinUrl: optionalUrlSchema,
  githubUrl: optionalUrlSchema,
});

const recruiterProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  phone: optionalPhoneSchema,
  designation: z.string().trim().min(2, 'Designation is required.').max(120),
  linkedinUrl: optionalUrlSchema,
});

function serializeUserSummary(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
  };
}

function serializeCandidateProfile(profile: CandidateProfileRow, user: UserRow) {
  return {
    id: profile.id,
    userId: profile.userId,
    fullName: user.fullName,
    email: user.email,
    phone: profile.phone,
    location: profile.location,
    summary: profile.summary,
    skills: profile.skills,
    education: profile.education,
    experience: profile.experience,
    resumeUrl: profile.resumeUrl,
    portfolioUrl: profile.portfolioUrl,
    linkedinUrl: profile.linkedinUrl,
    githubUrl: profile.githubUrl,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

function serializeRecruiterProfile(profile: RecruiterProfileRow, user: UserRow) {
  return {
    id: profile.id,
    userId: profile.userId,
    fullName: user.fullName,
    email: user.email,
    phone: profile.phone,
    designation: profile.designation,
    linkedinUrl: profile.linkedinUrl,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

function enforceOwnership(req: Request, _res: Response, next: NextFunction): void {
  const paramUserId = req.params.userId;
  if (paramUserId && paramUserId !== 'me' && paramUserId !== req.user?.userId) {
    next(
      new AppError(
        "You do not have permission to access or modify another user's profile.",
        403,
        'FORBIDDEN',
      ),
    );
    return;
  }
  next();
}

async function getMyCandidateProfileHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const db = getDb();
    const userId = req.user!.userId;

    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      throw new AppError('Authenticated user not found.', 401, 'UNAUTHORIZED');
    }

    const [profile] = await db
      .select()
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, userId))
      .limit(1);

    res.status(200).json({
      success: true,
      data: {
        user: serializeUserSummary(user),
        profile: profile ? serializeCandidateProfile(profile, user) : null,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function upsertMyCandidateProfileHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = candidateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid candidate profile input.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const db = getDb();
    const userId = req.user!.userId;
    const data = parsed.data;

    const result = await db.transaction(async (tx) => {
      const [updatedUser] = await tx
        .update(users)
        .set({
          fullName: data.fullName,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId))
        .returning();

      if (!updatedUser) {
        throw new AppError('Authenticated user not found.', 401, 'UNAUTHORIZED');
      }

      const [existing] = await tx
        .select({ id: candidateProfiles.id })
        .from(candidateProfiles)
        .where(eq(candidateProfiles.userId, userId))
        .limit(1);

      if (existing) {
        const [updated] = await tx
          .update(candidateProfiles)
          .set({
            phone: data.phone,
            location: data.location,
            summary: data.summary,
            skills: data.skills,
            education: data.education,
            experience: data.experience,
            resumeUrl: data.resumeUrl,
            portfolioUrl: data.portfolioUrl,
            linkedinUrl: data.linkedinUrl,
            githubUrl: data.githubUrl,
            updatedAt: new Date(),
          })
          .where(eq(candidateProfiles.userId, userId))
          .returning();

        return { user: updatedUser, profile: updated, created: false };
      }

      const [created] = await tx
        .insert(candidateProfiles)
        .values({
          userId,
          phone: data.phone,
          location: data.location,
          summary: data.summary,
          skills: data.skills,
          education: data.education,
          experience: data.experience,
          resumeUrl: data.resumeUrl,
          portfolioUrl: data.portfolioUrl,
          linkedinUrl: data.linkedinUrl,
          githubUrl: data.githubUrl,
        })
        .returning();

      return { user: updatedUser, profile: created, created: true };
    });

    res.status(result.created ? 201 : 200).json({
      success: true,
      data: {
        user: serializeUserSummary(result.user),
        profile: serializeCandidateProfile(result.profile, result.user),
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getMyRecruiterProfileHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const db = getDb();
    const userId = req.user!.userId;

    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      throw new AppError('Authenticated user not found.', 401, 'UNAUTHORIZED');
    }

    const [profile] = await db
      .select()
      .from(recruiterProfiles)
      .where(eq(recruiterProfiles.userId, userId))
      .limit(1);

    res.status(200).json({
      success: true,
      data: {
        user: serializeUserSummary(user),
        profile: profile ? serializeRecruiterProfile(profile, user) : null,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function upsertMyRecruiterProfileHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = recruiterProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid recruiter profile input.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const db = getDb();
    const userId = req.user!.userId;
    const data = parsed.data;

    const result = await db.transaction(async (tx) => {
      const [updatedUser] = await tx
        .update(users)
        .set({
          fullName: data.fullName,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId))
        .returning();

      if (!updatedUser) {
        throw new AppError('Authenticated user not found.', 401, 'UNAUTHORIZED');
      }

      const [existing] = await tx
        .select({ id: recruiterProfiles.id })
        .from(recruiterProfiles)
        .where(eq(recruiterProfiles.userId, userId))
        .limit(1);

      if (existing) {
        const [updated] = await tx
          .update(recruiterProfiles)
          .set({
            phone: data.phone,
            designation: data.designation,
            linkedinUrl: data.linkedinUrl,
            updatedAt: new Date(),
          })
          .where(eq(recruiterProfiles.userId, userId))
          .returning();

        return { user: updatedUser, profile: updated, created: false };
      }

      const [created] = await tx
        .insert(recruiterProfiles)
        .values({
          userId,
          phone: data.phone,
          designation: data.designation,
          linkedinUrl: data.linkedinUrl,
        })
        .returning();

      return { user: updatedUser, profile: created, created: true };
    });

    res.status(result.created ? 201 : 200).json({
      success: true,
      data: {
        user: serializeUserSummary(result.user),
        profile: serializeRecruiterProfile(result.profile, result.user),
      },
    });
  } catch (err) {
    next(err);
  }
}

// Candidate profile routes
profilesRouter.get('/candidate/me', requireAuth, requireRole('candidate'), getMyCandidateProfileHandler);
profilesRouter.post('/candidate/me', requireAuth, requireRole('candidate'), upsertMyCandidateProfileHandler);
profilesRouter.put('/candidate/me', requireAuth, requireRole('candidate'), upsertMyCandidateProfileHandler);
profilesRouter.get(
  '/candidate/:userId',
  requireAuth,
  requireRole('candidate'),
  enforceOwnership,
  getMyCandidateProfileHandler,
);
profilesRouter.put(
  '/candidate/:userId',
  requireAuth,
  requireRole('candidate'),
  enforceOwnership,
  upsertMyCandidateProfileHandler,
);

// Recruiter profile routes
profilesRouter.get('/recruiter/me', requireAuth, requireRole('recruiter'), getMyRecruiterProfileHandler);
profilesRouter.post('/recruiter/me', requireAuth, requireRole('recruiter'), upsertMyRecruiterProfileHandler);
profilesRouter.put('/recruiter/me', requireAuth, requireRole('recruiter'), upsertMyRecruiterProfileHandler);
profilesRouter.get(
  '/recruiter/:userId',
  requireAuth,
  requireRole('recruiter'),
  enforceOwnership,
  getMyRecruiterProfileHandler,
);
profilesRouter.put(
  '/recruiter/:userId',
  requireAuth,
  requireRole('recruiter'),
  enforceOwnership,
  upsertMyRecruiterProfileHandler,
);
