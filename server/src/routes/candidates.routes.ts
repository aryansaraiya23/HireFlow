import { and, desc, eq, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { buildExactCosineSimilaritySql, buildLocationSqlCondition } from '../db/filters.js';
import { getDb } from '../db/index.js';
import { candidateProfiles, companyMembers, users } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  getActiveEmbeddingProvider,
  normalizeSqlCosineSimilarity,
  resolveFreshCandidateScalarEmbedding,
} from '../services/embedding.service.js';
import {
  estimateCandidateExperienceYears,
  scoreCandidateForQuery,
} from '../services/matching.service.js';
import {
  extractLocationIntent,
  getSkillFilterVariants,
  normalizeSearchQuery,
} from '../services/query-normalization.service.js';

export const candidatesRouter = Router();

candidatesRouter.use(requireAuth, requireRole('recruiter'));

const searchCandidatesQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  skills: z.string().trim().max(300).optional(),
  location: z.string().trim().max(120).optional(),
  minExp: z.coerce.number().int().min(0).max(50).optional(),
  maxExp: z.coerce.number().int().min(0).max(50).optional(),
  availability: z.enum(['actively_looking', 'open_to_opportunities']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

async function assertActiveRecruiterMembership(userId: string) {
  const db = getDb();
  const [membership] = await db
    .select({
      id: companyMembers.id,
      companyId: companyMembers.companyId,
      role: companyMembers.role,
    })
    .from(companyMembers)
    .where(and(eq(companyMembers.userId, userId), eq(companyMembers.status, 'active')))
    .limit(1);

  if (!membership) {
    throw new AppError(
      'An active company membership is required to search candidates.',
      403,
      'FORBIDDEN',
    );
  }
  return membership;
}

// Recruiter: universal candidate discovery (never exposes email/phone or non-discoverable/not_looking candidates)
candidatesRouter.get('/search', async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertActiveRecruiterMembership(req.user!.userId);

    const parsed = searchCandidatesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid candidate search parameters.';
      throw new AppError(firstIssue, 400, 'VALIDATION_ERROR');
    }

    const { q, skills, location, minExp, maxExp, availability, page, limit } = parsed.data;
    const skillList = skills
      ? Array.from(
          new Set(
            skills
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        )
      : [];

    const queryNorm = q && q.length > 0 ? normalizeSearchQuery(q) : null;
    const locationIntent = queryNorm ? extractLocationIntent(queryNorm.normalizedQuery) : null;
    const effectiveLocationFilter = location || locationIntent?.mandatoryLocation || '';
    const effectiveQuery = locationIntent
      ? locationIntent.queryWithoutLocation || queryNorm!.normalizedQuery
      : '';

    const db = getDb();

    // Privacy & availability rules: only discoverable, non-not_looking, non-deleted candidates
    const conditions: SQL[] = [
      isNull(users.deletedAt),
      eq(users.role, 'candidate'),
      eq(candidateProfiles.isDiscoverable, true),
      ne(candidateProfiles.availability, 'not_looking'),
    ];

    if (availability) {
      conditions.push(eq(candidateProfiles.availability, availability));
    }

    if (effectiveLocationFilter) {
      const locCond = buildLocationSqlCondition(candidateProfiles.location, effectiveLocationFilter);
      if (locCond) {
        conditions.push(locCond);
      }
    }

    if (skillList.length > 0) {
      for (const s of skillList) {
        const variants = getSkillFilterVariants(s);
        const exactAliasSql = sql.join(
          variants.map((v) => sql`${v}`),
          sql`, `,
        );
        conditions.push(
          sql`EXISTS (SELECT 1 FROM unnest(${candidateProfiles.skills}) AS sk WHERE sk ILIKE ${`%${s}%`} OR lower(btrim(sk)) IN (${exactAliasSql}))`,
        );
      }
    }

    // Optional query embedding computed first so PostgreSQL can evaluate exact scalar cosine similarity
    let queryEmbedding: number[] | null = null;
    let queryModel: string | null = null;
    if (effectiveQuery.length > 0) {
      const provider = getActiveEmbeddingProvider();
      if (provider) {
        try {
          queryEmbedding = await provider.embedText(effectiveQuery, 'RETRIEVAL_QUERY');
          queryModel = provider.modelName;
        } catch {
          queryEmbedding = null;
        }
      }
    }

    const semanticSimilaritySql = buildExactCosineSimilaritySql(
      candidateProfiles.embedding,
      candidateProfiles.embeddingStatus,
      candidateProfiles.embeddingModel,
      queryEmbedding,
      queryModel,
    );

    const rows = await db
      .select({
        userId: users.id,
        fullName: users.fullName,
        location: candidateProfiles.location,
        summary: candidateProfiles.summary,
        skills: candidateProfiles.skills,
        experience: candidateProfiles.experience,
        education: candidateProfiles.education,
        portfolioUrl: candidateProfiles.portfolioUrl,
        linkedinUrl: candidateProfiles.linkedinUrl,
        githubUrl: candidateProfiles.githubUrl,
        availability: candidateProfiles.availability,
        allowInvitations: candidateProfiles.allowInvitations,
        availabilityUpdatedAt: candidateProfiles.availabilityUpdatedAt,
        updatedAt: candidateProfiles.updatedAt,
        hasEmbedding: sql<boolean>`${candidateProfiles.embedding} IS NOT NULL`,
        embeddingHash: candidateProfiles.embeddingHash,
        embeddingStatus: candidateProfiles.embeddingStatus,
        embeddingModel: candidateProfiles.embeddingModel,
        semanticSimilarity: semanticSimilaritySql,
      })
      .from(candidateProfiles)
      .innerJoin(users, eq(candidateProfiles.userId, users.id))
      .where(and(...conditions))
      .orderBy(desc(candidateProfiles.availabilityUpdatedAt), desc(candidateProfiles.updatedAt));

    const filteredRows = rows.filter((row) => {
      if (minExp === undefined && maxExp === undefined) return true;
      const years = estimateCandidateExperienceYears(row.experience);
      if (years === null) {
        return minExp === undefined || minExp === 0;
      }
      if (minExp !== undefined && years < minExp) return false;
      if (maxExp !== undefined && years > maxExp) return false;
      return true;
    });

    const scored = await Promise.all(
      filteredRows.map(async (row) => {
        const freshCand = await resolveFreshCandidateScalarEmbedding({
          userId: row.userId,
          location: row.location,
          summary: row.summary,
          skills: row.skills,
          experience: row.experience,
          education: row.education,
          hasEmbedding: row.hasEmbedding,
          embeddingHash: row.embeddingHash,
          embeddingStatus: row.embeddingStatus,
          embeddingModel: row.embeddingModel,
        });

        const canUseSemantic =
          queryEmbedding !== null &&
          freshCand.isFreshReady &&
          freshCand.embeddingModel === queryModel;

        const semanticSim = canUseSemantic
          ? normalizeSqlCosineSimilarity(row.semanticSimilarity)
          : null;

        const match =
          effectiveQuery.length > 0 || skillList.length > 0 || locationIntent?.preferredLocation
            ? scoreCandidateForQuery(
                effectiveQuery || skillList.join(' '),
                {
                  location: row.location,
                  summary: row.summary,
                  skills: row.skills,
                  experience: row.experience,
                  education: row.education,
                },
                skillList,
                semanticSim,
                { preferredLocation: locationIntent?.preferredLocation ?? null },
              )
            : null;

        return {
          userId: row.userId,
          fullName: row.fullName,
          location: row.location,
          summary: row.summary,
          skills: row.skills,
          experience: row.experience,
          education: row.education,
          portfolioUrl: row.portfolioUrl,
          linkedinUrl: row.linkedinUrl,
          githubUrl: row.githubUrl,
          availability: row.availability,
          allowInvitations: row.allowInvitations,
          availabilityUpdatedAt: row.availabilityUpdatedAt,
          match,
        };
      }),
    );

    if (effectiveQuery.length > 0 || skillList.length > 0 || locationIntent?.preferredLocation) {
      scored.sort((a, b) => (b.match?.matchScore ?? 0) - (a.match?.matchScore ?? 0));
    }

    const total = scored.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const paginated = scored.slice(offset, offset + limit);

    res.status(200).json({
      success: true,
      data: {
        candidates: paginated,
        query: queryNorm
          ? {
              ...queryNorm,
              normalizedQuery: effectiveQuery,
              mandatoryLocation: locationIntent?.mandatoryLocation ?? null,
              preferredLocation: locationIntent?.preferredLocation ?? null,
            }
          : null,
        pagination: {
          page,
          limit,
          total,
          totalPages,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});
