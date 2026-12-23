import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { getGeminiApiKey } from '../config/env.js';
import { getDb } from '../db/index.js';
import {
  candidateProfiles,
  companies,
  jobs,
  type EducationEntry,
  type ExperienceEntry,
} from '../db/schema.js';

export const EMBEDDING_DIMENSIONS = 768;
export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface EmbeddingProvider {
  readonly modelName: string;
  readonly dimensions: number;
  embedText(text: string, taskType?: EmbeddingTaskType): Promise<number[]>;
}

/**
 * Extensible optional resume-derived fields for M11 without changing DB schema.
 * Direct PII (name, email, phone, URLs) must never be included.
 */
export interface CandidateResumeHighlights {
  skills?: string[];
  responsibilities?: string[];
  projects?: string[];
  achievements?: string[];
  qualifications?: string[];
}

export interface CandidateCanonicalInput {
  location: string;
  summary: string;
  skills: string[];
  experience: ExperienceEntry[];
  education: EducationEntry[];
  resumeHighlights?: CandidateResumeHighlights;
}

export interface JobCanonicalInput {
  title: string;
  companyName?: string | null;
  description: string;
  skillsRequired: string[];
  workMode: string;
  employmentType: string;
  location: string;
  experienceMinYears: number;
  experienceMaxYears: number | null;
  industry?: string | null;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeStringList(items: string[] | undefined): string[] {
  if (!items || items.length === 0) return [];
  return Array.from(
    new Set(items.map((item) => normalizeWhitespace(item)).filter((item) => item.length > 0)),
  ).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/**
 * Builds deterministic, PII-free, role-focused canonical text for candidate profiles.
 * Includes summary, skills, experience titles/descriptions, education, and resume highlights.
 * Excludes location, employer names, fullName, email, phone, and profile URLs.
 */
export function buildCandidateCanonicalText(input: CandidateCanonicalInput): string {
  const sections: string[] = [];

  const summary = normalizeWhitespace(input.summary);
  if (summary) {
    sections.push(`Summary: ${summary}`);
  }

  const combinedSkills = normalizeStringList([
    ...input.skills,
    ...(input.resumeHighlights?.skills ?? []),
  ]);
  if (combinedSkills.length > 0) {
    sections.push(`Skills: ${combinedSkills.join(', ')}`);
  }

  if (input.experience.length > 0) {
    const expLines = input.experience
      .map((exp) => {
        const title = normalizeWhitespace(exp.title);
        const desc = exp.description ? normalizeWhitespace(exp.description) : '';
        if (!title && !desc) return '';
        return desc ? `${title}: ${desc}` : title;
      })
      .filter(Boolean);
    if (expLines.length > 0) {
      sections.push(`Experience: ${expLines.join(' | ')}`);
    }
  }

  if (input.education.length > 0) {
    const eduLines = input.education
      .map((edu) => {
        const degree = normalizeWhitespace(edu.degree);
        const field = edu.fieldOfStudy ? normalizeWhitespace(edu.fieldOfStudy) : '';
        const institution = normalizeWhitespace(edu.institution);
        return `${degree}${field ? ` in ${field}` : ''} from ${institution}`;
      })
      .filter(Boolean);
    if (eduLines.length > 0) {
      sections.push(`Education: ${eduLines.join(' | ')}`);
    }
  }

  const highlights = input.resumeHighlights;
  if (highlights) {
    const responsibilities = normalizeStringList(highlights.responsibilities);
    if (responsibilities.length > 0) {
      sections.push(`Responsibilities: ${responsibilities.join(' | ')}`);
    }
    const projects = normalizeStringList(highlights.projects);
    if (projects.length > 0) {
      sections.push(`Projects: ${projects.join(' | ')}`);
    }
    const achievements = normalizeStringList(highlights.achievements);
    if (achievements.length > 0) {
      sections.push(`Achievements: ${achievements.join(' | ')}`);
    }
    const qualifications = normalizeStringList(highlights.qualifications);
    if (qualifications.length > 0) {
      sections.push(`Qualifications: ${qualifications.join(' | ')}`);
    }
  }

  return sections.join('\n');
}

/**
 * Builds deterministic, role-focused canonical text for job postings.
 * Includes only title, required skills, and description/responsibilities.
 * Excludes company name, industry, location, employment type, and work mode.
 */
export function buildJobCanonicalText(input: JobCanonicalInput): string {
  const sections: string[] = [];

  sections.push(`Title: ${normalizeWhitespace(input.title)}`);

  const skills = normalizeStringList(input.skillsRequired);
  if (skills.length > 0) {
    sections.push(`Required Skills: ${skills.join(', ')}`);
  }

  const description = normalizeWhitespace(input.description);
  if (description) {
    sections.push(`Description: ${description}`);
  }

  return sections.join('\n');
}

export function computeContentHash(canonicalText: string): string {
  return createHash('sha256').update(canonicalText, 'utf8').digest('hex');
}

export function computeCandidateCanonicalHash(input: CandidateCanonicalInput): string {
  return computeContentHash(buildCandidateCanonicalText(input));
}

export function computeJobCanonicalHash(input: JobCanonicalInput): string {
  return computeContentHash(buildJobCanonicalText(input));
}

function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (const v of vec) {
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly modelName = GEMINI_EMBEDDING_MODEL;
  public readonly dimensions = EMBEDDING_DIMENSIONS;
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async embedText(
    text: string,
    taskType: EmbeddingTaskType = 'RETRIEVAL_DOCUMENT',
  ): Promise<number[]> {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new Error('Cannot generate embedding for empty text.');
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:embedContent`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.apiKey,
      },
      body: JSON.stringify({
        model: `models/${this.modelName}`,
        content: {
          parts: [{ text: trimmed }],
        },
        taskType,
        outputDimensionality: this.dimensions,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(
        `Gemini embedding API failed (${response.status}): ${errorText.slice(0, 200)}`,
      );
    }

    const json = (await response.json()) as {
      embedding?: { values?: unknown };
    };
    const values = json.embedding?.values;

    if (
      !Array.isArray(values) ||
      values.length !== this.dimensions ||
      !values.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      throw new Error(
        `Invalid embedding vector returned by ${this.modelName} (expected ${this.dimensions} finite numbers).`,
      );
    }

    return l2Normalize(values as number[]);
  }
}

let providerOverride: EmbeddingProvider | null | 'disabled' = null;

export function setEmbeddingProviderOverride(
  provider: EmbeddingProvider | null | 'disabled',
): void {
  providerOverride = provider;
}

export function getActiveEmbeddingProvider(): EmbeddingProvider | null {
  if (providerOverride === 'disabled') {
    return null;
  }
  if (providerOverride) {
    return providerOverride;
  }
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return null;
  }
  return new GeminiEmbeddingProvider(apiKey);
}

export interface EmbeddingSyncResult {
  status: 'ready' | 'skipped' | 'unavailable' | 'failed';
  reason?: string;
}

export async function syncCandidateEmbedding(
  userId: string,
  providerArg?: EmbeddingProvider | null,
): Promise<EmbeddingSyncResult> {
  const db = getDb();

  const [profile] = await db
    .select({
      id: candidateProfiles.id,
      location: candidateProfiles.location,
      summary: candidateProfiles.summary,
      skills: candidateProfiles.skills,
      experience: candidateProfiles.experience,
      education: candidateProfiles.education,
      embeddingHash: candidateProfiles.embeddingHash,
      embeddingStatus: candidateProfiles.embeddingStatus,
      embedding: candidateProfiles.embedding,
    })
    .from(candidateProfiles)
    .where(eq(candidateProfiles.userId, userId))
    .limit(1);

  if (!profile) {
    return { status: 'skipped', reason: 'PROFILE_NOT_FOUND' };
  }

  const canonicalText = buildCandidateCanonicalText({
    location: profile.location,
    summary: profile.summary,
    skills: profile.skills,
    experience: profile.experience,
    education: profile.education,
  });
  const hash = computeContentHash(canonicalText);

  if (
    profile.embeddingHash === hash &&
    profile.embeddingStatus === 'ready' &&
    profile.embedding !== null
  ) {
    return { status: 'skipped', reason: 'HASH_UNCHANGED' };
  }

  const provider = providerArg !== undefined ? providerArg : getActiveEmbeddingProvider();
  if (!provider) {
    return { status: 'unavailable', reason: 'NO_PROVIDER_CONFIGURED' };
  }

  const isStillCurrent = async (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ): Promise<boolean> => {
    const [latest] = await tx
      .select({
        location: candidateProfiles.location,
        summary: candidateProfiles.summary,
        skills: candidateProfiles.skills,
        experience: candidateProfiles.experience,
        education: candidateProfiles.education,
      })
      .from(candidateProfiles)
      .where(eq(candidateProfiles.id, profile.id))
      .for('update');

    if (!latest) return false;
    const latestHash = computeCandidateCanonicalHash({
      location: latest.location,
      summary: latest.summary,
      skills: latest.skills,
      experience: latest.experience,
      education: latest.education,
    });
    return latestHash === hash;
  };

  try {
    const vectorValues = await provider.embedText(canonicalText, 'RETRIEVAL_DOCUMENT');
    if (
      vectorValues.length !== EMBEDDING_DIMENSIONS ||
      !vectorValues.every((v) => Number.isFinite(v))
    ) {
      throw new Error(
        `Provider returned invalid dimensions (${vectorValues.length}, expected ${EMBEDDING_DIMENSIONS}).`,
      );
    }

    const applied = await db.transaction(async (tx) => {
      if (!(await isStillCurrent(tx))) {
        return false;
      }

      await tx
        .update(candidateProfiles)
        .set({
          embedding: vectorValues,
          embeddingHash: hash,
          embeddingModel: provider.modelName,
          embeddingStatus: 'ready',
          embeddingUpdatedAt: new Date(),
        })
        .where(eq(candidateProfiles.id, profile.id));
      return true;
    });

    if (!applied) {
      return { status: 'skipped', reason: 'STALE_CONTENT' };
    }

    return { status: 'ready' };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown embedding error';
    console.warn(`[HireFlow Embedding] Candidate ${userId} embedding failed: ${message}`);

    await db
      .transaction(async (tx) => {
        if (!(await isStillCurrent(tx))) {
          return;
        }
        await tx
          .update(candidateProfiles)
          .set({
            embedding: null,
            embeddingHash: null,
            embeddingModel: null,
            embeddingStatus: 'failed',
            embeddingUpdatedAt: new Date(),
          })
          .where(eq(candidateProfiles.id, profile.id));
      })
      .catch(() => undefined);

    return { status: 'failed', reason: message };
  }
}

export async function syncJobEmbedding(
  jobId: string,
  providerArg?: EmbeddingProvider | null,
): Promise<EmbeddingSyncResult> {
  const db = getDb();

  const [jobRow] = await db
    .select({
      id: jobs.id,
      title: jobs.title,
      description: jobs.description,
      skillsRequired: jobs.skillsRequired,
      workMode: jobs.workMode,
      employmentType: jobs.employmentType,
      location: jobs.location,
      experienceMinYears: jobs.experienceMinYears,
      experienceMaxYears: jobs.experienceMaxYears,
      embeddingHash: jobs.embeddingHash,
      embeddingStatus: jobs.embeddingStatus,
      embedding: jobs.embedding,
      companyName: companies.name,
      industry: companies.industry,
    })
    .from(jobs)
    .innerJoin(companies, eq(jobs.companyId, companies.id))
    .where(eq(jobs.id, jobId))
    .limit(1);

  if (!jobRow) {
    return { status: 'skipped', reason: 'JOB_NOT_FOUND' };
  }

  const canonicalText = buildJobCanonicalText({
    title: jobRow.title,
    companyName: jobRow.companyName,
    description: jobRow.description,
    skillsRequired: jobRow.skillsRequired,
    workMode: jobRow.workMode,
    employmentType: jobRow.employmentType,
    location: jobRow.location,
    experienceMinYears: jobRow.experienceMinYears,
    experienceMaxYears: jobRow.experienceMaxYears,
    industry: jobRow.industry,
  });
  const hash = computeContentHash(canonicalText);

  if (
    jobRow.embeddingHash === hash &&
    jobRow.embeddingStatus === 'ready' &&
    jobRow.embedding !== null
  ) {
    return { status: 'skipped', reason: 'HASH_UNCHANGED' };
  }

  const provider = providerArg !== undefined ? providerArg : getActiveEmbeddingProvider();
  if (!provider) {
    return { status: 'unavailable', reason: 'NO_PROVIDER_CONFIGURED' };
  }

  const isStillCurrent = async (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ): Promise<boolean> => {
    const [latest] = await tx
      .select({
        title: jobs.title,
        description: jobs.description,
        skillsRequired: jobs.skillsRequired,
        workMode: jobs.workMode,
        employmentType: jobs.employmentType,
        location: jobs.location,
        experienceMinYears: jobs.experienceMinYears,
        experienceMaxYears: jobs.experienceMaxYears,
        companyName: companies.name,
        industry: companies.industry,
      })
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(eq(jobs.id, jobRow.id))
      .for('update');

    if (!latest) return false;
    const latestHash = computeJobCanonicalHash({
      title: latest.title,
      companyName: latest.companyName,
      description: latest.description,
      skillsRequired: latest.skillsRequired,
      workMode: latest.workMode,
      employmentType: latest.employmentType,
      location: latest.location,
      experienceMinYears: latest.experienceMinYears,
      experienceMaxYears: latest.experienceMaxYears,
      industry: latest.industry,
    });
    return latestHash === hash;
  };

  try {
    const vectorValues = await provider.embedText(canonicalText, 'RETRIEVAL_DOCUMENT');
    if (
      vectorValues.length !== EMBEDDING_DIMENSIONS ||
      !vectorValues.every((v) => Number.isFinite(v))
    ) {
      throw new Error(
        `Provider returned invalid dimensions (${vectorValues.length}, expected ${EMBEDDING_DIMENSIONS}).`,
      );
    }

    const applied = await db.transaction(async (tx) => {
      if (!(await isStillCurrent(tx))) {
        return false;
      }

      await tx
        .update(jobs)
        .set({
          embedding: vectorValues,
          embeddingHash: hash,
          embeddingModel: provider.modelName,
          embeddingStatus: 'ready',
          embeddingUpdatedAt: new Date(),
        })
        .where(eq(jobs.id, jobRow.id));
      return true;
    });

    if (!applied) {
      return { status: 'skipped', reason: 'STALE_CONTENT' };
    }

    return { status: 'ready' };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown embedding error';
    console.warn(`[HireFlow Embedding] Job ${jobId} embedding failed: ${message}`);

    await db
      .transaction(async (tx) => {
        if (!(await isStillCurrent(tx))) {
          return;
        }
        await tx
          .update(jobs)
          .set({
            embedding: null,
            embeddingHash: null,
            embeddingModel: null,
            embeddingStatus: 'failed',
            embeddingUpdatedAt: new Date(),
          })
          .where(eq(jobs.id, jobRow.id));
      })
      .catch(() => undefined);

    return { status: 'failed', reason: message };
  }
}

function runDeduplicatedSync(
  id: string,
  inFlightMap: Map<string, Promise<EmbeddingSyncResult>>,
  pendingResyncSet: Set<string>,
  syncFn: (targetId: string) => Promise<EmbeddingSyncResult>,
  options?: { resyncIfContentChanged?: boolean },
): Promise<EmbeddingSyncResult> | null {
  if (!getActiveEmbeddingProvider()) return null;

  const existing = inFlightMap.get(id);
  if (existing) {
    if (options?.resyncIfContentChanged) {
      pendingResyncSet.add(id);
    }
    return existing;
  }

  const syncPromise = syncFn(id)
    .catch(
      (err): EmbeddingSyncResult => ({
        status: 'failed',
        reason: err instanceof Error ? err.message : 'Unknown embedding sync error',
      }),
    )
    .finally(() => {
      inFlightMap.delete(id);
      if (pendingResyncSet.delete(id)) {
        runDeduplicatedSync(id, inFlightMap, pendingResyncSet, syncFn);
      }
    });

  inFlightMap.set(id, syncPromise);
  return syncPromise;
}

const inFlightCandidateSyncs = new Map<string, Promise<EmbeddingSyncResult>>();
const pendingCandidateResyncs = new Set<string>();

/**
 * Conditionally invalidates a stale candidate embedding only if the stored hash still matches
 * the observed stale hash.
 */
export async function invalidateStaleCandidateEmbedding(
  userId: string,
  observedStaleHash: string | null,
): Promise<void> {
  const db = getDb();
  const hashMatcher =
    observedStaleHash === null
      ? isNull(candidateProfiles.embeddingHash)
      : eq(candidateProfiles.embeddingHash, observedStaleHash);

  await db
    .update(candidateProfiles)
    .set({
      embedding: null,
      embeddingHash: null,
      embeddingModel: null,
      embeddingStatus: 'pending',
      embeddingUpdatedAt: new Date(),
    })
    .where(
      and(
        eq(candidateProfiles.userId, userId),
        eq(candidateProfiles.embeddingStatus, 'ready'),
        hashMatcher,
      ),
    );
}

/**
 * Formats a validated 768-dim vector as a pgvector literal for exact SQL cosine distance queries.
 */
export function toPgVectorLiteral(vec: number[]): string {
  if (vec.length !== EMBEDDING_DIMENSIONS || !vec.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new Error(`Invalid vector for pgvector query (expected ${EMBEDDING_DIMENSIONS} finite numbers).`);
  }
  return `[${vec.join(',')}]`;
}

/**
 * Normalizes a scalar SQL cosine similarity `1 - (a <=> b)` to match JS `cosineSimilarity`:
 * null/undefined stays null (deterministic fallback); NaN (stored zero vector) becomes 0;
 * finite numbers are clamped to [0, 1].
 */
export function normalizeSqlCosineSimilarity(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (Number.isNaN(num)) return 0;
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(1, num));
}

/**
 * Validates candidate embedding freshness without transferring the 768-float vector to Node.js.
 * Preserves the exact same invalidation/lazy-sync rules and providerOverride guard.
 */
export async function resolveFreshCandidateScalarEmbedding(
  candidate: CandidateCanonicalInput & {
    userId: string;
    hasEmbedding: boolean;
    embeddingHash: string | null;
    embeddingStatus: 'pending' | 'ready' | 'failed';
    embeddingModel: string | null;
  },
): Promise<{
  isFreshReady: boolean;
  embeddingStatus: 'pending' | 'ready' | 'failed';
  embeddingModel: string | null;
}> {
  const expectedHash = computeCandidateCanonicalHash(candidate);
  const hashIsCurrent = candidate.embeddingHash === expectedHash;

  if (hashIsCurrent && candidate.embeddingStatus === 'ready' && candidate.hasEmbedding) {
    return {
      isFreshReady: true,
      embeddingStatus: candidate.embeddingStatus,
      embeddingModel: candidate.embeddingModel,
    };
  }

  if (providerOverride === null) {
    if (candidate.embeddingStatus === 'ready' && !hashIsCurrent) {
      await invalidateStaleCandidateEmbedding(candidate.userId, candidate.embeddingHash);
      triggerCandidateEmbeddingSync(candidate.userId);
    } else if (candidate.embeddingStatus === 'pending') {
      triggerCandidateEmbeddingSync(candidate.userId);
    }
  }

  return {
    isFreshReady: false,
    embeddingStatus: candidate.embeddingStatus === 'failed' ? 'failed' : 'pending',
    embeddingModel: null,
  };
}

/**
 * Ensures stale or un-synced pending candidate embeddings are handled safely:
 * stale ready hashes are invalidated, pending profiles trigger deduplicated lazy sync,
 * and failed profiles preserve deterministic fallback.
 */
export async function resolveFreshCandidateEmbedding(
  candidate: CandidateCanonicalInput & {
    userId: string;
    embedding: number[] | null;
    embeddingHash: string | null;
    embeddingStatus: 'pending' | 'ready' | 'failed';
    embeddingModel: string | null;
  },
): Promise<{
  embedding: number[] | null;
  embeddingStatus: 'pending' | 'ready' | 'failed';
  embeddingModel: string | null;
}> {
  const expectedHash = computeCandidateCanonicalHash(candidate);
  const hashIsCurrent = candidate.embeddingHash === expectedHash;

  if (hashIsCurrent && candidate.embeddingStatus === 'ready' && candidate.embedding !== null) {
    return {
      embedding: candidate.embedding,
      embeddingStatus: candidate.embeddingStatus,
      embeddingModel: candidate.embeddingModel,
    };
  }

  if (providerOverride === null) {
    // Only invalidate/auto-sync DB rows under real runtime provider configuration.
    // Under any test provider override, resolvers never mutate existing database embeddings.
    if (candidate.embeddingStatus === 'ready' && !hashIsCurrent) {
      await invalidateStaleCandidateEmbedding(candidate.userId, candidate.embeddingHash);
      triggerCandidateEmbeddingSync(candidate.userId);
    } else if (candidate.embeddingStatus === 'pending') {
      triggerCandidateEmbeddingSync(candidate.userId);
    }
  }

  return {
    embedding: null,
    embeddingStatus: candidate.embeddingStatus === 'failed' ? 'failed' : 'pending',
    embeddingModel: null,
  };
}

export function triggerCandidateEmbeddingSync(
  userId: string,
  options?: { resyncIfContentChanged?: boolean },
): Promise<EmbeddingSyncResult> | null {
  return runDeduplicatedSync(
    userId,
    inFlightCandidateSyncs,
    pendingCandidateResyncs,
    syncCandidateEmbedding,
    options,
  );
}

const inFlightJobSyncs = new Map<string, Promise<EmbeddingSyncResult>>();
const pendingJobResyncs = new Set<string>();

/**
 * Conditionally invalidates a stale job embedding only if the stored hash still matches
 * the observed stale hash, preventing concurrent newer syncs from being overwritten.
 */
export async function invalidateStaleJobEmbedding(
  jobId: string,
  observedStaleHash: string | null,
): Promise<void> {
  const db = getDb();
  const hashMatcher =
    observedStaleHash === null ? isNull(jobs.embeddingHash) : eq(jobs.embeddingHash, observedStaleHash);

  await db
    .update(jobs)
    .set({
      embedding: null,
      embeddingHash: null,
      embeddingModel: null,
      embeddingStatus: 'pending',
      embeddingUpdatedAt: new Date(),
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.embeddingStatus, 'ready'), hashMatcher));
}

/**
 * Validates job embedding freshness without transferring the 768-float vector to Node.js.
 * Preserves the exact same invalidation/lazy-sync rules and providerOverride guard.
 */
export async function resolveFreshJobScalarEmbedding(
  job: JobCanonicalInput & {
    id: string;
    hasEmbedding: boolean;
    embeddingHash: string | null;
    embeddingStatus: 'pending' | 'ready' | 'failed';
    embeddingModel: string | null;
  },
): Promise<{
  isFreshReady: boolean;
  embeddingStatus: 'pending' | 'ready' | 'failed';
  embeddingModel: string | null;
}> {
  const expectedHash = computeJobCanonicalHash(job);
  const hashIsCurrent = job.embeddingHash === expectedHash;

  if (hashIsCurrent && job.embeddingStatus === 'ready' && job.hasEmbedding) {
    return {
      isFreshReady: true,
      embeddingStatus: job.embeddingStatus,
      embeddingModel: job.embeddingModel,
    };
  }

  if (providerOverride === null) {
    if (job.embeddingStatus === 'ready' && !hashIsCurrent) {
      await invalidateStaleJobEmbedding(job.id, job.embeddingHash);
      triggerJobEmbeddingSync(job.id);
    } else if (job.embeddingStatus === 'pending') {
      triggerJobEmbeddingSync(job.id);
    }
  }

  return {
    isFreshReady: false,
    embeddingStatus: job.embeddingStatus === 'failed' ? 'failed' : 'pending',
    embeddingModel: null,
  };
}

/**
 * Ensures stale or un-synced pending job embeddings are invalidated/queued at most once
 * concurrently per job. Works safely when no embedding provider is configured.
 */
export async function resolveFreshJobEmbedding(
  job: JobCanonicalInput & {
    id: string;
    embedding: number[] | null;
    embeddingHash: string | null;
    embeddingStatus: 'pending' | 'ready' | 'failed';
    embeddingModel: string | null;
  },
): Promise<{
  embedding: number[] | null;
  embeddingStatus: 'pending' | 'ready' | 'failed';
  embeddingModel: string | null;
}> {
  const expectedHash = computeJobCanonicalHash(job);
  const hashIsCurrent = job.embeddingHash === expectedHash;

  if (hashIsCurrent && job.embeddingStatus === 'ready' && job.embedding !== null) {
    return {
      embedding: job.embedding,
      embeddingStatus: job.embeddingStatus,
      embeddingModel: job.embeddingModel,
    };
  }

  if (providerOverride === null) {
    // Only invalidate/auto-sync DB rows under real runtime provider configuration.
    // Under any test provider override, resolvers never mutate existing database embeddings.
    if (job.embeddingStatus === 'ready' && !hashIsCurrent) {
      await invalidateStaleJobEmbedding(job.id, job.embeddingHash);
      triggerJobEmbeddingSync(job.id);
    } else if (job.embeddingStatus === 'pending') {
      triggerJobEmbeddingSync(job.id);
    }
  }

  return {
    embedding: null,
    embeddingStatus: job.embeddingStatus === 'failed' ? 'failed' : 'pending',
    embeddingModel: null,
  };
}

export function triggerJobEmbeddingSync(
  jobId: string,
  options?: { resyncIfContentChanged?: boolean },
): Promise<EmbeddingSyncResult> | null {
  return runDeduplicatedSync(
    jobId,
    inFlightJobSyncs,
    pendingJobResyncs,
    syncJobEmbedding,
    options,
  );
}
