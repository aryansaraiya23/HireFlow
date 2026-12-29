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
import {
  computeCandidateCanonicalHash,
  triggerCandidateEmbeddingSync,
} from '../services/embedding.service.js';
import { acquireCandidateResumeLock } from '../services/resume.service.js';
import {
  mergeEducationEntries,
  mergeExperienceEntries,
  mergeSkills,
} from '../utils/resumeMerge.js';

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
  availability: z
    .enum(['actively_looking', 'open_to_opportunities', 'not_looking'])
    .optional(),
  isDiscoverable: z.boolean().optional(),
  allowInvitations: z.boolean().optional(),
});

const availabilityUpdateSchema = z
  .object({
    availability: z
      .enum(['actively_looking', 'open_to_opportunities', 'not_looking'])
      .optional(),
    isDiscoverable: z.boolean().optional(),
    allowInvitations: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.availability !== undefined ||
      data.isDiscoverable !== undefined ||
      data.allowInvitations !== undefined,
    { message: 'Provide at least one availability or privacy preference field to update.' },
  );

const resumeSuggestionsSaveSchema = z
  .object({
    expectedResumeVersionId: z
      .string({ message: 'expectedResumeVersionId is required for extraction-based saves.' })
      .uuid('expectedResumeVersionId must be a valid UUID.'),
    resumeSuggestions: z
      .object({
        summary: z
          .object({
            operation: z.literal('replace'),
            value: z
              .string()
              .trim()
              .min(10, 'Professional summary must be at least 10 characters.')
              .max(2000),
          })
          .strict()
          .optional(),
        skills: z
          .object({
            operation: z.enum(['replace', 'append']),
            value: z
              .array(z.string().trim().min(1).max(60))
              .min(1, 'Provide at least one skill.')
              .max(50, 'Maximum 50 skills allowed.'),
          })
          .strict()
          .optional(),
        experience: z
          .object({
            operation: z.enum(['replace', 'append']),
            value: z.array(experienceEntrySchema).max(20),
          })
          .strict()
          .optional(),
        education: z
          .object({
            operation: z.enum(['replace', 'append']),
            value: z.array(educationEntrySchema).max(20),
          })
          .strict()
          .optional(),
      })
      .strict()
      .refine(
        (s) =>
          s.summary !== undefined ||
          s.skills !== undefined ||
          s.experience !== undefined ||
          s.education !== undefined,
        { message: 'Select at least one extracted field to save.' },
      ),
  })
  .strict();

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
    availability: profile.availability,
    isDiscoverable: profile.isDiscoverable,
    allowInvitations: profile.allowInvitations,
    availabilityUpdatedAt: profile.availabilityUpdatedAt,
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
    const rawBody =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const isExtractionSave =
      'resumeSuggestions' in rawBody || 'expectedResumeVersionId' in rawBody;

    if (isExtractionSave) {
      const parsed = resumeSuggestionsSaveSchema.safeParse(rawBody);
      if (!parsed.success) {
        const firstIssue =
          parsed.error.issues[0]?.message ?? 'Invalid resume suggestion save payload.';
        throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
      }

      const db = getDb();
      const userId = req.user!.userId;
      const { expectedResumeVersionId, resumeSuggestions } = parsed.data;

      const result = await db.transaction(async (tx) => {
        // Serialize atomically against resume replacement/removal in Phase 2
        await acquireCandidateResumeLock(tx, userId);

        const [user] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
        if (!user) {
          throw new AppError('Authenticated user not found.', 401, 'UNAUTHORIZED');
        }

        const [existing] = await tx
          .select()
          .from(candidateProfiles)
          .where(eq(candidateProfiles.userId, userId))
          .for('update');

        if (!existing) {
          throw new AppError(
            'Create your candidate profile before applying extracted resume suggestions.',
            404,
            'PROFILE_NOT_FOUND',
          );
        }

        if (existing.currentResumeVersionId !== expectedResumeVersionId) {
          throw new AppError(
            'Your current resume has changed or been removed. Please re-run extraction before saving suggestions.',
            409,
            'STALE_RESUME_VERSION',
          );
        }

        const changedFields: string[] = [];
        let nextSummary = existing.summary;
        let nextSkills = existing.skills;
        let nextExperience = existing.experience;
        let nextEducation = existing.education;

        if (resumeSuggestions.summary !== undefined) {
          const proposed = resumeSuggestions.summary.value.trim();
          if (proposed !== existing.summary) {
            nextSummary = proposed;
            changedFields.push('summary');
          }
        }

        if (resumeSuggestions.skills !== undefined) {
          const merged = mergeSkills(
            existing.skills,
            resumeSuggestions.skills.value,
            resumeSuggestions.skills.operation,
          );
          if (merged.merged.length > 50) {
            throw new AppError(
              'Merged skills exceed the maximum limit of 50 skills.',
              400,
              'VALIDATION_ERROR',
            );
          }
          if (merged.merged.length < 1) {
            throw new AppError('At least one skill is required.', 400, 'VALIDATION_ERROR');
          }
          if (merged.changed) {
            nextSkills = merged.merged;
            changedFields.push('skills');
          }
        }

        if (resumeSuggestions.experience !== undefined) {
          const merged = mergeExperienceEntries(
            existing.experience,
            resumeSuggestions.experience.value,
            resumeSuggestions.experience.operation,
          );
          if (merged.merged.length > 20) {
            throw new AppError(
              'Merged experience exceeds the maximum limit of 20 entries.',
              400,
              'VALIDATION_ERROR',
            );
          }
          if (merged.changed) {
            nextExperience = merged.merged;
            changedFields.push('experience');
          }
        }

        if (resumeSuggestions.education !== undefined) {
          const merged = mergeEducationEntries(
            existing.education,
            resumeSuggestions.education.value,
            resumeSuggestions.education.operation,
          );
          if (merged.merged.length > 20) {
            throw new AppError(
              'Merged education exceeds the maximum limit of 20 entries.',
              400,
              'VALIDATION_ERROR',
            );
          }
          if (merged.changed) {
            nextEducation = merged.merged;
            changedFields.push('education');
          }
        }

        // If no actual changes occurred (e.g. every proposed item was an exact duplicate),
        // preserve existing row and M10 embedding completely untouched.
        if (changedFields.length === 0) {
          return {
            user,
            profile: existing,
            changedFields,
            shouldSyncEmbedding: false,
            embeddingInvalidated: false,
          };
        }

        const nextSemanticHash = computeCandidateCanonicalHash({
          location: existing.location,
          summary: nextSummary,
          skills: nextSkills,
          experience: nextExperience,
          education: nextEducation,
        });
        const semanticContentChanged = existing.embeddingHash !== nextSemanticHash;
        const now = new Date();

        const [updated] = await tx
          .update(candidateProfiles)
          .set({
            summary: nextSummary,
            skills: nextSkills,
            experience: nextExperience,
            education: nextEducation,
            ...(semanticContentChanged
              ? {
                  embedding: null,
                  embeddingHash: null,
                  embeddingModel: null,
                  embeddingStatus: 'pending' as const,
                }
              : {}),
            updatedAt: now,
          })
          .where(eq(candidateProfiles.id, existing.id))
          .returning();

        return {
          user,
          profile: updated,
          changedFields,
          shouldSyncEmbedding: semanticContentChanged,
          embeddingInvalidated: semanticContentChanged,
        };
      });

      if (result.shouldSyncEmbedding) {
        triggerCandidateEmbeddingSync(userId, { resyncIfContentChanged: true });
      }

      res.status(200).json({
        success: true,
        data: {
          user: serializeUserSummary(result.user),
          profile: serializeCandidateProfile(result.profile, result.user),
          changedFields: result.changedFields,
          embeddingInvalidated: result.embeddingInvalidated,
        },
      });
      return;
    }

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
        .select({
          id: candidateProfiles.id,
          availability: candidateProfiles.availability,
          embeddingHash: candidateProfiles.embeddingHash,
        })
        .from(candidateProfiles)
        .where(eq(candidateProfiles.userId, userId))
        .limit(1);

      const now = new Date();
      if (existing) {
        const availabilityChanged =
          data.availability !== undefined && data.availability !== existing.availability;
        const nextSemanticHash = computeCandidateCanonicalHash({
          location: data.location,
          summary: data.summary,
          skills: data.skills,
          experience: data.experience,
          education: data.education,
        });
        const semanticContentChanged = existing.embeddingHash !== nextSemanticHash;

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
            ...(data.availability !== undefined ? { availability: data.availability } : {}),
            ...(data.isDiscoverable !== undefined ? { isDiscoverable: data.isDiscoverable } : {}),
            ...(data.allowInvitations !== undefined
              ? { allowInvitations: data.allowInvitations }
              : {}),
            ...(availabilityChanged ? { availabilityUpdatedAt: now } : {}),
            ...(semanticContentChanged
              ? {
                  embedding: null,
                  embeddingHash: null,
                  embeddingModel: null,
                  embeddingStatus: 'pending' as const,
                }
              : {}),
            updatedAt: now,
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
          availability: data.availability ?? 'not_looking',
          isDiscoverable: data.isDiscoverable ?? false,
          allowInvitations: data.allowInvitations ?? false,
          availabilityUpdatedAt: now,
        })
        .returning();

      return { user: updatedUser, profile: created, created: true };
    });

    triggerCandidateEmbeddingSync(userId, { resyncIfContentChanged: true });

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

async function getMyCandidateAvailabilityHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const db = getDb();
    const userId = req.user!.userId;

    const [profile] = await db
      .select({
        availability: candidateProfiles.availability,
        isDiscoverable: candidateProfiles.isDiscoverable,
        allowInvitations: candidateProfiles.allowInvitations,
        availabilityUpdatedAt: candidateProfiles.availabilityUpdatedAt,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, userId))
      .limit(1);

    if (!profile) {
      throw new AppError(
        'Create your candidate profile before managing availability preferences.',
        404,
        'PROFILE_NOT_FOUND',
      );
    }

    res.status(200).json({
      success: true,
      data: profile,
    });
  } catch (err) {
    next(err);
  }
}

async function updateMyCandidateAvailabilityHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = availabilityUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid availability input.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const db = getDb();
    const userId = req.user!.userId;
    const data = parsed.data;

    const [existing] = await db
      .select({
        id: candidateProfiles.id,
        availability: candidateProfiles.availability,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, userId))
      .limit(1);

    if (!existing) {
      throw new AppError(
        'Create your candidate profile before updating availability preferences.',
        404,
        'PROFILE_NOT_FOUND',
      );
    }

    const now = new Date();
    const availabilityChanged =
      data.availability !== undefined && data.availability !== existing.availability;

    const [updated] = await db
      .update(candidateProfiles)
      .set({
        ...(data.availability !== undefined ? { availability: data.availability } : {}),
        ...(data.isDiscoverable !== undefined ? { isDiscoverable: data.isDiscoverable } : {}),
        ...(data.allowInvitations !== undefined
          ? { allowInvitations: data.allowInvitations }
          : {}),
        ...(availabilityChanged ? { availabilityUpdatedAt: now } : {}),
        updatedAt: now,
      })
      .where(eq(candidateProfiles.userId, userId))
      .returning({
        availability: candidateProfiles.availability,
        isDiscoverable: candidateProfiles.isDiscoverable,
        allowInvitations: candidateProfiles.allowInvitations,
        availabilityUpdatedAt: candidateProfiles.availabilityUpdatedAt,
      });

    res.status(200).json({
      success: true,
      data: updated,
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
  '/candidate/me/availability',
  requireAuth,
  requireRole('candidate'),
  getMyCandidateAvailabilityHandler,
);
profilesRouter.patch(
  '/candidate/me/availability',
  requireAuth,
  requireRole('candidate'),
  updateMyCandidateAvailabilityHandler,
);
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
