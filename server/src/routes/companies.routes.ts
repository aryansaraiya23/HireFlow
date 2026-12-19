import { and, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  companies,
  companyMembers,
  jobs,
  recruiterProfiles,
  users,
  type CompanyRow,
} from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { evictUserFromCompanyInternalConversations } from '../socket.js';

export const companiesRouter = Router();

companiesRouter.use(requireAuth);

const uuidSchema = z.string().uuid('Invalid identifier.');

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

const optionalTextSchema = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null));

const companyInputSchema = z.object({
  name: z.string().trim().min(2, 'Company name must be at least 2 characters.').max(150),
  industry: z.string().trim().min(2, 'Industry is required.').max(100),
  description: z
    .string()
    .trim()
    .min(10, 'Company description must be at least 10 characters.')
    .max(2000),
  websiteUrl: optionalUrlSchema,
  linkedinUrl: optionalUrlSchema,
  logoUrl: optionalUrlSchema,
  headquarters: optionalTextSchema(150),
});

const memberActionSchema = z.object({
  action: z.enum(['approve', 'reject']),
});

function normalizeCompanyName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function slugifyCompanyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getPgConstraint(err: unknown): { code?: string; constraint?: string } {
  if (typeof err !== 'object' || err === null) return {};
  const record = err as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  return {
    code: record.code ?? record.cause?.code,
    constraint: record.constraint ?? record.cause?.constraint,
  };
}

function serializeCompany(company: CompanyRow) {
  return {
    id: company.id,
    name: company.name,
    slug: company.slug,
    logoUrl: company.logoUrl,
    industry: company.industry,
    description: company.description,
    websiteUrl: company.websiteUrl,
    linkedinUrl: company.linkedinUrl,
    headquarters: company.headquarters,
    isVerified: company.isVerified,
    createdAt: company.createdAt,
    updatedAt: company.updatedAt,
  };
}

const directoryQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  industry: z.string().trim().max(100).optional(),
  location: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// Authenticated Company Directory: browse & filter registered companies
companiesRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = directoryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid company search parameters.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const { q, industry, location, page, limit } = parsed.data;
    const db = getDb();
    const conditions: SQL[] = [];

    if (q) {
      const pattern = `%${q}%`;
      conditions.push(or(ilike(companies.name, pattern), ilike(companies.description, pattern))!);
    }
    if (industry) {
      conditions.push(ilike(companies.industry, `%${industry}%`));
    }
    if (location) {
      conditions.push(ilike(companies.headquarters, `%${location}%`));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (page - 1) * limit;

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(companies)
      .where(whereClause);

    const rows = await db
      .select({
        id: companies.id,
        name: companies.name,
        slug: companies.slug,
        logoUrl: companies.logoUrl,
        industry: companies.industry,
        description: companies.description,
        websiteUrl: companies.websiteUrl,
        linkedinUrl: companies.linkedinUrl,
        headquarters: companies.headquarters,
        isVerified: companies.isVerified,
        openJobsCount: sql<number>`count(CASE WHEN ${jobs.status} = 'open' THEN 1 END)::int`,
      })
      .from(companies)
      .leftJoin(jobs, eq(companies.id, jobs.companyId))
      .where(whereClause)
      .groupBy(companies.id)
      .orderBy(desc(sql`count(CASE WHEN ${jobs.status} = 'open' THEN 1 END)`), companies.name)
      .limit(limit)
      .offset(offset);

    res.status(200).json({
      success: true,
      data: {
        companies: rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

// Search existing companies so recruiters can request to join
companiesRouter.get(
  '/search',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const db = getDb();

    const rows = rawQuery
      ? await db
          .select({
            id: companies.id,
            name: companies.name,
            slug: companies.slug,
            industry: companies.industry,
            headquarters: companies.headquarters,
            logoUrl: companies.logoUrl,
            websiteUrl: companies.websiteUrl,
          })
          .from(companies)
          .where(
            or(ilike(companies.name, `%${rawQuery}%`), ilike(companies.slug, `%${rawQuery}%`)),
          )
          .limit(20)
      : await db
          .select({
            id: companies.id,
            name: companies.name,
            slug: companies.slug,
            industry: companies.industry,
            headquarters: companies.headquarters,
            logoUrl: companies.logoUrl,
            websiteUrl: companies.websiteUrl,
          })
          .from(companies)
          .limit(20);

    res.status(200).json({
      success: true,
      data: { companies: rows },
    });
  } catch (err) {
    next(err);
  }
});

// Get logged-in recruiter's company membership (and shared company only if status === 'active')
companiesRouter.get(
  '/me',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const db = getDb();
    const userId = req.user!.userId;

    const memberships = await db
      .select({
        membership: companyMembers,
        company: companies,
      })
      .from(companyMembers)
      .innerJoin(companies, eq(companyMembers.companyId, companies.id))
      .where(eq(companyMembers.userId, userId))
      .orderBy(desc(companyMembers.updatedAt))
      .limit(5);

    const preferred =
      memberships.find((m) => m.membership.status === 'active') ??
      memberships.find((m) => m.membership.status === 'pending') ??
      memberships[0] ??
      null;

    if (!preferred) {
      res.status(200).json({
        success: true,
        data: {
          membership: null,
          company: null,
        },
      });
      return;
    }

    const { membership, company } = preferred;

    res.status(200).json({
      success: true,
      data: {
        membership: {
          id: membership.id,
          companyId: membership.companyId,
          companyName: company.name,
          companySlug: company.slug,
          role: membership.role,
          status: membership.status,
          createdAt: membership.createdAt,
          updatedAt: membership.updatedAt,
        },
        // Pending or rejected members must not access protected company details
        company: membership.status === 'active' ? serializeCompany(company) : null,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Create a new company and atomically assign creator as active admin
companiesRouter.post(
  '/',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = companyInputSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid company input.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const data = parsed.data;
    const normalizedName = normalizeCompanyName(data.name);
    const slug = slugifyCompanyName(data.name);

    if (!slug) {
      throw new AppError(
        'Company name must include at least one alphanumeric character.',
        400,
        'VALIDATION_ERROR',
      );
    }

    const db = getDb();
    const userId = req.user!.userId;

    const result = await db.transaction(async (tx) => {
      const existingMembership = await tx
        .select({ id: companyMembers.id, status: companyMembers.status })
        .from(companyMembers)
        .where(
          and(
            eq(companyMembers.userId, userId),
            inArray(companyMembers.status, ['active', 'pending']),
          ),
        )
        .limit(1);

      if (existingMembership.length > 0) {
        throw new AppError(
          'You already have an active or pending company membership.',
          409,
          'ACTIVE_OR_PENDING_MEMBERSHIP_EXISTS',
        );
      }

      const existingCompany = await tx
        .select({ id: companies.id })
        .from(companies)
        .where(or(eq(companies.normalizedName, normalizedName), eq(companies.slug, slug)))
        .limit(1);

      if (existingCompany.length > 0) {
        throw new AppError(
          'A company with this name already exists. Request to join it instead.',
          409,
          'COMPANY_ALREADY_EXISTS',
        );
      }

      const [createdCompany] = await tx
        .insert(companies)
        .values({
          name: data.name.trim(),
          normalizedName,
          slug,
          industry: data.industry,
          description: data.description,
          websiteUrl: data.websiteUrl,
          linkedinUrl: data.linkedinUrl,
          logoUrl: data.logoUrl,
          headquarters: data.headquarters,
        })
        .returning();

      const [createdMembership] = await tx
        .insert(companyMembers)
        .values({
          companyId: createdCompany.id,
          userId,
          role: 'admin',
          status: 'active',
        })
        .returning();

      return { company: createdCompany, membership: createdMembership };
    });

    res.status(201).json({
      success: true,
      data: {
        company: serializeCompany(result.company),
        membership: {
          id: result.membership.id,
          companyId: result.company.id,
          companyName: result.company.name,
          companySlug: result.company.slug,
          role: result.membership.role,
          status: result.membership.status,
          createdAt: result.membership.createdAt,
          updatedAt: result.membership.updatedAt,
        },
      },
    });
  } catch (err) {
    const pgErr = getPgConstraint(err);
    if (pgErr.code === '23505') {
      if (pgErr.constraint === 'company_members_one_active_or_pending_per_user_idx') {
        next(
          new AppError(
            'You already have an active or pending company membership.',
            409,
            'ACTIVE_OR_PENDING_MEMBERSHIP_EXISTS',
          ),
        );
        return;
      }
      next(
        new AppError(
          'A company with this name already exists. Request to join it instead.',
          409,
          'COMPANY_ALREADY_EXISTS',
        ),
      );
      return;
    }
    next(err);
  }
});

// Request membership in an existing company (pending approval by an active company admin)
companiesRouter.post(
  '/:companyId/join',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const idCheck = uuidSchema.safeParse(req.params.companyId);
    if (!idCheck.success) {
      throw new AppError('Invalid company ID.', 400, 'VALIDATION_ERROR');
    }

    const companyId = idCheck.data;
    const userId = req.user!.userId;
    const db = getDb();

    const result = await db.transaction(async (tx) => {
      const [company] = await tx
        .select()
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1);

      if (!company) {
        throw new AppError('Company not found.', 404, 'COMPANY_NOT_FOUND');
      }

      const existingActiveOrPending = await tx
        .select({ id: companyMembers.id, companyId: companyMembers.companyId })
        .from(companyMembers)
        .where(
          and(
            eq(companyMembers.userId, userId),
            inArray(companyMembers.status, ['active', 'pending']),
          ),
        )
        .limit(1);

      if (existingActiveOrPending.length > 0) {
        throw new AppError(
          'You already have an active or pending company membership.',
          409,
          'ACTIVE_OR_PENDING_MEMBERSHIP_EXISTS',
        );
      }

      const existingSameCompany = await tx
        .select({ id: companyMembers.id, status: companyMembers.status })
        .from(companyMembers)
        .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, userId)))
        .limit(1);

      if (existingSameCompany.length > 0) {
        throw new AppError(
          'You have already submitted a membership request for this company.',
          409,
          'MEMBERSHIP_ALREADY_EXISTS',
        );
      }

      const [membership] = await tx
        .insert(companyMembers)
        .values({
          companyId,
          userId,
          role: 'member',
          status: 'pending',
        })
        .returning();

      return { company, membership };
    });

    res.status(201).json({
      success: true,
      data: {
        membership: {
          id: result.membership.id,
          companyId: result.company.id,
          companyName: result.company.name,
          companySlug: result.company.slug,
          role: result.membership.role,
          status: result.membership.status,
          createdAt: result.membership.createdAt,
          updatedAt: result.membership.updatedAt,
        },
      },
    });
  } catch (err) {
    const pgErr = getPgConstraint(err);
    if (pgErr.code === '23505') {
      if (pgErr.constraint === 'company_members_one_active_or_pending_per_user_idx') {
        next(
          new AppError(
            'You already have an active or pending company membership.',
            409,
            'ACTIVE_OR_PENDING_MEMBERSHIP_EXISTS',
          ),
        );
        return;
      }
      next(
        new AppError(
          'You have already submitted a membership request for this company.',
          409,
          'MEMBERSHIP_ALREADY_EXISTS',
        ),
      );
      return;
    }
    next(err);
  }
});

// Active company admin: update shared company profile
companiesRouter.put(
  '/:companyId',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const idCheck = uuidSchema.safeParse(req.params.companyId);
    if (!idCheck.success) {
      throw new AppError('Invalid company ID.', 400, 'VALIDATION_ERROR');
    }

    const parsed = companyInputSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid company input.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const companyId = idCheck.data;
    const userId = req.user!.userId;
    const data = parsed.data;
    const normalizedName = normalizeCompanyName(data.name);
    const slug = slugifyCompanyName(data.name);
    if (!slug) {
      throw new AppError(
        'Company name must include at least one alphanumeric character.',
        400,
        'VALIDATION_ERROR',
      );
    }

    const db = getDb();

    const [adminMembership] = await db
      .select({ id: companyMembers.id })
      .from(companyMembers)
      .where(
        and(
          eq(companyMembers.companyId, companyId),
          eq(companyMembers.userId, userId),
          eq(companyMembers.role, 'admin'),
          eq(companyMembers.status, 'active'),
        ),
      )
      .limit(1);

    if (!adminMembership) {
      throw new AppError(
        'Only active company admins can update company details.',
        403,
        'FORBIDDEN',
      );
    }

    const [updatedCompany] = await db
      .update(companies)
      .set({
        name: data.name.trim(),
        normalizedName,
        slug,
        industry: data.industry,
        description: data.description,
        websiteUrl: data.websiteUrl,
        linkedinUrl: data.linkedinUrl,
        logoUrl: data.logoUrl,
        headquarters: data.headquarters,
        updatedAt: new Date(),
      })
      .where(eq(companies.id, companyId))
      .returning();

    res.status(200).json({
      success: true,
      data: {
        company: serializeCompany(updatedCompany),
      },
    });
  } catch (err) {
    const pgErr = getPgConstraint(err);
    if (pgErr.code === '23505') {
      next(new AppError('Another company already uses this name.', 409, 'COMPANY_ALREADY_EXISTS'));
      return;
    }
    next(err);
  }
});

// Active company admin: list company members & pending requests
companiesRouter.get(
  '/:companyId/members',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.companyId);
      if (!idCheck.success) {
        throw new AppError('Invalid company ID.', 400, 'VALIDATION_ERROR');
      }

      const companyId = idCheck.data;
      const userId = req.user!.userId;
      const db = getDb();

      const [adminMembership] = await db
        .select({ id: companyMembers.id })
        .from(companyMembers)
        .where(
          and(
            eq(companyMembers.companyId, companyId),
            eq(companyMembers.userId, userId),
            eq(companyMembers.role, 'admin'),
            eq(companyMembers.status, 'active'),
          ),
        )
        .limit(1);

      if (!adminMembership) {
        throw new AppError(
          'Only active company admins can view company memberships.',
          403,
          'FORBIDDEN',
        );
      }

      const rows = await db
        .select({
          id: companyMembers.id,
          userId: companyMembers.userId,
          role: companyMembers.role,
          status: companyMembers.status,
          createdAt: companyMembers.createdAt,
          updatedAt: companyMembers.updatedAt,
          fullName: users.fullName,
          email: users.email,
          designation: recruiterProfiles.designation,
        })
        .from(companyMembers)
        .innerJoin(users, eq(companyMembers.userId, users.id))
        .leftJoin(recruiterProfiles, eq(companyMembers.userId, recruiterProfiles.userId))
        .where(eq(companyMembers.companyId, companyId))
        .orderBy(desc(companyMembers.createdAt));

      res.status(200).json({
        success: true,
        data: { members: rows },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Active company admin: approve or reject a pending membership request (concurrency-safe)
companiesRouter.patch(
  '/:companyId/members/:memberId',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyIdCheck = uuidSchema.safeParse(req.params.companyId);
      const memberIdCheck = uuidSchema.safeParse(req.params.memberId);
      if (!companyIdCheck.success || !memberIdCheck.success) {
        throw new AppError('Invalid company or member ID.', 400, 'VALIDATION_ERROR');
      }

      const parsedAction = memberActionSchema.safeParse(req.body);
      if (!parsedAction.success) {
        throw new AppError('Action must be either "approve" or "reject".', 400, 'VALIDATION_ERROR');
      }

      const companyId = companyIdCheck.data;
      const memberId = memberIdCheck.data;
      const actingUserId = req.user!.userId;
      const nextStatus = parsedAction.data.action === 'approve' ? 'active' : 'rejected';
      const db = getDb();

      const updatedMember = await db.transaction(async (tx) => {
        const [adminMembership] = await tx
          .select({ id: companyMembers.id })
          .from(companyMembers)
          .where(
            and(
              eq(companyMembers.companyId, companyId),
              eq(companyMembers.userId, actingUserId),
              eq(companyMembers.role, 'admin'),
              eq(companyMembers.status, 'active'),
            ),
          )
          .limit(1);

        if (!adminMembership) {
          throw new AppError(
            'Only active company admins can approve or reject membership requests.',
            403,
            'FORBIDDEN',
          );
        }

        // Atomic transition only from 'pending' -> prevents concurrent double-processing
        const [updated] = await tx
          .update(companyMembers)
          .set({
            status: nextStatus,
            role: 'member',
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(companyMembers.id, memberId),
              eq(companyMembers.companyId, companyId),
              eq(companyMembers.status, 'pending'),
            ),
          )
          .returning();

        if (!updated) {
          const [existing] = await tx
            .select({ id: companyMembers.id, status: companyMembers.status })
            .from(companyMembers)
            .where(and(eq(companyMembers.id, memberId), eq(companyMembers.companyId, companyId)))
            .limit(1);

          if (!existing) {
            throw new AppError('Membership request not found.', 404, 'MEMBER_NOT_FOUND');
          }

          throw new AppError(
            `Membership request has already been processed (status: ${existing.status}).`,
            409,
            'MEMBERSHIP_ALREADY_PROCESSED',
          );
        }

        return updated;
      });

      res.status(200).json({
        success: true,
        data: {
          member: updatedMember,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Active company admin: remove an active member from the company
companiesRouter.delete(
  '/:companyId/members/:memberId',
  requireRole('recruiter'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyIdCheck = uuidSchema.safeParse(req.params.companyId);
      const memberIdCheck = uuidSchema.safeParse(req.params.memberId);
      if (!companyIdCheck.success || !memberIdCheck.success) {
        throw new AppError('Invalid company or member ID.', 400, 'VALIDATION_ERROR');
      }

      const companyId = companyIdCheck.data;
      const memberId = memberIdCheck.data;
      const actingUserId = req.user!.userId;
      const db = getDb();

      const removedMember = await db.transaction(async (tx) => {
        const [adminMembership] = await tx
          .select({ id: companyMembers.id })
          .from(companyMembers)
          .where(
            and(
              eq(companyMembers.companyId, companyId),
              eq(companyMembers.userId, actingUserId),
              eq(companyMembers.role, 'admin'),
              eq(companyMembers.status, 'active'),
            ),
          )
          .limit(1);

        if (!adminMembership) {
          throw new AppError(
            'Only active company admins can remove company members.',
            403,
            'FORBIDDEN',
          );
        }

        const [deleted] = await tx
          .delete(companyMembers)
          .where(
            and(
              eq(companyMembers.id, memberId),
              eq(companyMembers.companyId, companyId),
              eq(companyMembers.status, 'active'),
              ne(companyMembers.userId, actingUserId),
            ),
          )
          .returning();

        if (!deleted) {
          const [existing] = await tx
            .select({
              id: companyMembers.id,
              userId: companyMembers.userId,
              status: companyMembers.status,
            })
            .from(companyMembers)
            .where(and(eq(companyMembers.id, memberId), eq(companyMembers.companyId, companyId)))
            .limit(1);

          if (!existing) {
            throw new AppError('Company member not found.', 404, 'MEMBER_NOT_FOUND');
          }
          if (existing.userId === actingUserId) {
            throw new AppError(
              'Admins cannot remove themselves from the company.',
              400,
              'CANNOT_REMOVE_SELF',
            );
          }
          throw new AppError(
            `Only active members can be removed (current status: ${existing.status}).`,
            409,
            'MEMBER_NOT_ACTIVE',
          );
        }

        return deleted;
      });

      await evictUserFromCompanyInternalConversations(removedMember.userId, companyId);

      res.status(200).json({
        success: true,
        data: {
          removedMemberId: removedMember.id,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// Authenticated Company Directory: public company detail + open jobs + active recruiters (no private info)
companiesRouter.get(
  '/:companyIdOrSlug',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawParam = typeof req.params.companyIdOrSlug === 'string' ? req.params.companyIdOrSlug.trim() : '';
      if (!rawParam) {
        throw new AppError('Company identifier is required.', 400, 'VALIDATION_ERROR');
      }

      const isUuid = uuidSchema.safeParse(rawParam).success;
      const db = getDb();

      const [company] = await db
        .select()
        .from(companies)
        .where(isUuid ? eq(companies.id, rawParam) : eq(companies.slug, rawParam.toLowerCase()))
        .limit(1);

      if (!company) {
        throw new AppError('Company not found.', 404, 'COMPANY_NOT_FOUND');
      }

      const openJobs = await db
        .select({
          id: jobs.id,
          title: jobs.title,
          location: jobs.location,
          workMode: jobs.workMode,
          employmentType: jobs.employmentType,
          experienceMinYears: jobs.experienceMinYears,
          experienceMaxYears: jobs.experienceMaxYears,
          salaryMin: jobs.salaryMin,
          salaryMax: jobs.salaryMax,
          salaryCurrency: jobs.salaryCurrency,
          totalVacancies: jobs.totalVacancies,
          skillsRequired: jobs.skillsRequired,
          publishedAt: jobs.publishedAt,
        })
        .from(jobs)
        .where(and(eq(jobs.companyId, company.id), eq(jobs.status, 'open')))
        .orderBy(desc(jobs.publishedAt), desc(jobs.createdAt));

      const activeRecruiters = await db
        .select({
          userId: users.id,
          fullName: users.fullName,
          role: companyMembers.role,
          designation: recruiterProfiles.designation,
          linkedinUrl: recruiterProfiles.linkedinUrl,
        })
        .from(companyMembers)
        .innerJoin(users, eq(companyMembers.userId, users.id))
        .leftJoin(recruiterProfiles, eq(users.id, recruiterProfiles.userId))
        .where(
          and(
            eq(companyMembers.companyId, company.id),
            eq(companyMembers.status, 'active'),
            isNull(users.deletedAt),
          ),
        )
        .orderBy(companyMembers.role, users.fullName);

      res.status(200).json({
        success: true,
        data: {
          company: serializeCompany(company),
          openJobs,
          activeRecruiters,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
