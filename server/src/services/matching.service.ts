import type { EducationEntry, EmbeddingStatus, ExperienceEntry } from '../db/schema.js';
import {
  buildCandidateCanonicalText,
  buildJobCanonicalText,
  type CandidateResumeHighlights,
} from './embedding.service.js';
import {
  extractQueryRequirements,
  getSkillFilterVariants,
  matchesLocationValue,
  normalizeSearchQuery,
  normalizeSkillCanonical,
} from './query-normalization.service.js';

export const MATCH_WEIGHTS = {
  semantic: 0.55,
  skill: 0.35,
  experience: 0.1,
} as const;

export const FALLBACK_MATCH_WEIGHTS = {
  keyword: 0.45,
  skill: 0.4,
  experience: 0.15,
} as const;

export type MatchMode = 'hybrid' | 'deterministic';

/**
 * Separate empirical calibration bands for gemini-embedding-001 (768-dim) cosine similarity.
 * Asymmetric query->document and symmetric document->document pairs occupy distinct cosine
 * distributions, so they must not share one raw threshold.
 *
 * Calibrated scores map [floor..mid] -> [0..50] and [mid..ceiling] -> [50..100] (clamped).
 * These are relative relevance scores, NOT probabilities.
 */
export const SEMANTIC_CALIBRATION = {
  queryToJob: { floor: 0.54, mid: 0.6, ceiling: 0.75 },
  queryToCandidate: { floor: 0.54, mid: 0.6, ceiling: 0.74 },
  candidateToJob: { floor: 0.66, mid: 0.73, ceiling: 0.88 },
} as const;

export type SemanticSpace = keyof typeof SEMANTIC_CALIBRATION;

export const QUERY_TO_JOB_SEMANTIC_RELEVANCE_MIN = 48;
/**
 * When a query triggers a broad DOMAIN_CONCEPT_MAP entry (e.g. "software engineering jobs"),
 * sufficiently strong calibrated semantic relevance (>= 60, ~0.63 raw cosine on queryToJob)
 * establishes domain membership even when a role's specific skills (e.g. C, RTOS, Solidity)
 * are absent from the predefined map.
 */
export const STRONG_SEMANTIC_DOMAIN_MIN = 60;

export function calibrateSemanticSimilarity(
  rawCosine: number,
  space: SemanticSpace,
): number {
  const clamped = Math.max(0, Math.min(1, rawCosine));
  const { floor, mid, ceiling } = SEMANTIC_CALIBRATION[space];
  if (clamped <= floor) return 0;
  if (clamped >= ceiling) return 100;
  if (clamped <= mid) {
    return Math.round(((clamped - floor) / (mid - floor)) * 50);
  }
  return Math.round(50 + ((clamped - mid) / (ceiling - mid)) * 50);
}

/**
 * Threshold below which a candidate profile lacks corroborating structured evidence
 * (e.g. only a brief bio with no skills, experience, or education). Sparse profiles
 * remain discoverable — never rejected and never assigned invented qualifications —
 * while their semantic confidence score is dampened gently.
 */
export const SPARSE_PROFILE_COMPLETENESS_THRESHOLD = 0.35;

export function computeProfileCompleteness(candidate: MatchableCandidate): {
  score: number;
  missingSections: string[];
} {
  const missingSections: string[] = [];

  const summaryLen = candidate.summary.trim().length;
  let summaryPoints = 0;
  if (summaryLen >= 150) summaryPoints = 0.25;
  else if (summaryLen >= 60) summaryPoints = 0.2;
  else if (summaryLen > 0) summaryPoints = 0.1;
  else missingSections.push('summary');

  const skillCount =
    candidate.skills.length + (candidate.resumeHighlights?.skills?.length ?? 0);
  let skillPoints = 0;
  if (skillCount >= 5) skillPoints = 0.3;
  else if (skillCount >= 3) skillPoints = 0.22;
  else if (skillCount >= 1) skillPoints = 0.12;
  else missingSections.push('skills');

  const expCount = candidate.experience.length;
  const hasExpDesc = candidate.experience.some(
    (e) => Boolean(e.description && e.description.trim().length >= 20),
  );
  let expPoints = 0;
  if (expCount >= 2) expPoints = 0.3;
  else if (expCount === 1 && hasExpDesc) expPoints = 0.25;
  else if (expCount === 1) expPoints = 0.18;
  else missingSections.push('experience');

  const eduPoints = candidate.education.length >= 1 ? 0.15 : 0;
  if (eduPoints === 0) missingSections.push('education');

  const score = Math.round((summaryPoints + skillPoints + expPoints + eduPoints) * 100) / 100;
  return { score, missingSections };
}

function applySparseProfileDamping(
  calibratedScore: number,
  completeness: { score: number; missingSections: string[] },
): { score: number; note: string | null } {
  if (completeness.score >= SPARSE_PROFILE_COMPLETENESS_THRESHOLD) {
    return { score: calibratedScore, note: null };
  }
  const factor = 0.6 + (completeness.score / SPARSE_PROFILE_COMPLETENESS_THRESHOLD) * 0.4;
  const adjusted = Math.round(calibratedScore * factor);
  const missingText =
    completeness.missingSections.length > 0
      ? ` (missing ${completeness.missingSections.join(', ')})`
      : '';
  return {
    score: Math.max(0, Math.min(100, adjusted)),
    note: `Limited profile evidence${missingText}; semantic confidence adjusted`,
  };
}

export interface ExperienceFitResult {
  status: 'strong_fit' | 'under_qualified' | 'over_qualified' | 'unspecified';
  candidateYears: number | null;
  requiredMinYears: number;
  requiredMaxYears: number | null;
  summary: string;
}

export interface MatchExplanation {
  matchScore: number;
  mode: MatchMode;
  semanticScore: number | null;
  rawCosineSimilarity?: number | null;
  profileCompleteness?: number;
  skillScore: number;
  experienceScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  experienceFit: ExperienceFitResult;
  evidence: string[];
}

export interface MatchableJob {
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
  embedding?: number[] | null;
  embeddingStatus?: EmbeddingStatus;
  embeddingModel?: string | null;
}

export interface MatchableCandidate {
  location: string;
  summary: string;
  skills: string[];
  experience: ExperienceEntry[];
  education: EducationEntry[];
  resumeHighlights?: CandidateResumeHighlights;
  embedding?: number[] | null;
  embeddingStatus?: EmbeddingStatus;
  embeddingModel?: string | null;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'are',
  'was',
  'were',
  'will',
  'have',
  'has',
  'had',
  'you',
  'your',
  'our',
  'into',
  'about',
  'role',
  'work',
  'team',
  'years',
  'year',
  'who',
  'whom',
  'whose',
  'also',
  'too',
  'knows',
  'know',
  'someone',
  'looking',
]);

/**
 * Generic cross-profession words that must NOT act as independent lexical proof that a job
 * belongs to a requested professional domain (e.g. "management" matching HR Manager on
 * "quantitative modeling and risk management", or "developer" matching unrelated tech roles).
 */
const GENERIC_ROLE_TOKENS = new Set([
  'management',
  'manager',
  'managers',
  'managing',
  'research',
  'researcher',
  'developer',
  'developers',
  'development',
  'engineer',
  'engineers',
  'engineering',
  'programmer',
  'architect',
  'specialist',
  'analyst',
  'lead',
  'leader',
  'leadership',
  'senior',
  'junior',
  'mid',
  'staff',
  'principal',
  'associate',
  'intern',
  'internship',
  'coordinator',
  'director',
  'officer',
  'executive',
  'head',
  'operations',
  'operation',
  'operational',
  'strategy',
  'strategic',
  'planning',
  'analysis',
  'review',
  'process',
  'processes',
  'systems',
  'system',
  'team',
  'teams',
  'business',
  'corporate',
  'client',
  'clients',
  'communication',
  'communications',
  'project',
  'projects',
  'program',
  'programs',
  'product',
  'products',
  'risk',
  'growth',
  'support',
  'service',
  'services',
  'solutions',
  'solution',
  'platform',
  'study',
  'studies',
  'work',
  'working',
  'role',
  'roles',
  'job',
  'jobs',
  'skills',
  'skill',
  'tools',
  'tool',
  'build',
  'builds',
  'building',
  'design',
  'designs',
  'designing',
  'professional',
  'experienced',
  'experience',
  'general',
  'global',
  'enterprise',
  'company',
  'compliance',
  'reporting',
  'models',
  'model',
  'modeling',
]);

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  const raw = dot / denom;
  return Math.max(0, Math.min(1, raw));
}

function normalizeSkill(skill: string): string {
  return normalizeSkillCanonical(skill);
}

/**
 * Unidirectional capability satisfaction for broad database skill requirements:
 * possessing PostgreSQL proves SQL capability, and MongoDB/Redis prove NoSQL capability.
 */
const IMPLIED_SKILL_REQUIREMENT_SATISFIERS: Record<string, string[]> = {
  sql: ['sql', 'postgresql', 'mysql', 'sqlite', 'oracle'],
  nosql: ['nosql', 'mongodb', 'redis', 'dynamodb', 'cassandra', 'elasticsearch'],
};

export function computeSkillMatch(
  requiredSkills: string[],
  candidateSkills: string[],
): {
  score: number;
  matchedSkills: string[];
  missingSkills: string[];
} {
  const uniqueRequired: string[] = [];
  const seenReq = new Set<string>();
  for (const s of requiredSkills) {
    const norm = normalizeSkill(s);
    if (norm && !seenReq.has(norm)) {
      seenReq.add(norm);
      uniqueRequired.push(s.trim());
    }
  }

  if (uniqueRequired.length === 0) {
    return { score: 100, matchedSkills: [], missingSkills: [] };
  }

  const candSet = new Set(candidateSkills.map(normalizeSkill).filter(Boolean));
  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const reqSkill of uniqueRequired) {
    const canonReq = normalizeSkill(reqSkill);
    const satisfiers = IMPLIED_SKILL_REQUIREMENT_SATISFIERS[canonReq];
    const isMatched =
      candSet.has(canonReq) ||
      (satisfiers ? satisfiers.some((s) => candSet.has(s)) : false);
    if (isMatched) {
      matchedSkills.push(reqSkill);
    } else {
      missingSkills.push(reqSkill);
    }
  }

  const score = Math.round((matchedSkills.length / uniqueRequired.length) * 100);
  return { score, matchedSkills, missingSkills };
}

function parseYearMonth(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/present|current|now/i.test(trimmed)) {
    const now = new Date();
    return now.getFullYear() + now.getMonth() / 12;
  }
  const ym = trimmed.match(/^(\d{4})[-/](\d{1,2})/);
  if (ym) {
    const y = Number.parseInt(ym[1], 10);
    const m = Math.max(1, Math.min(12, Number.parseInt(ym[2], 10)));
    return y + (m - 1) / 12;
  }
  const yOnly = trimmed.match(/(\d{4})/);
  if (yOnly) {
    return Number.parseInt(yOnly[1], 10);
  }
  return null;
}

export function estimateCandidateExperienceYears(experience: ExperienceEntry[]): number | null {
  if (!experience || experience.length === 0) return null;

  let totalYears = 0;
  let parsedAny = false;
  const now = new Date();
  const currentFrac = now.getFullYear() + now.getMonth() / 12;

  for (const entry of experience) {
    const start = parseYearMonth(entry.startDate);
    if (start === null) continue;
    const end = parseYearMonth(entry.endDate) ?? currentFrac;
    if (end >= start) {
      totalYears += Math.max(0.25, end - start);
      parsedAny = true;
    }
  }

  if (!parsedAny) return null;
  return Math.round(totalYears * 10) / 10;
}

export function computeExperienceFit(
  requiredMinYears: number,
  requiredMaxYears: number | null,
  candidateExperience: ExperienceEntry[],
): { score: number; fit: ExperienceFitResult } {
  const candidateYears = estimateCandidateExperienceYears(candidateExperience);

  if (candidateYears === null) {
    if (requiredMinYears === 0) {
      return {
        score: 80,
        fit: {
          status: 'unspecified',
          candidateYears: null,
          requiredMinYears,
          requiredMaxYears,
          summary: 'Entry-level role (0+ years required); candidate experience not itemized.',
        },
      };
    }
    return {
      score: 40,
      fit: {
        status: 'unspecified',
        candidateYears: null,
        requiredMinYears,
        requiredMaxYears,
        summary: `Role requires ${requiredMinYears}+ years; candidate experience dates not provided.`,
      },
    };
  }

  if (candidateYears < requiredMinYears) {
    const gap = requiredMinYears - candidateYears;
    const score = Math.max(15, Math.round(100 - gap * 25));
    return {
      score,
      fit: {
        status: 'under_qualified',
        candidateYears,
        requiredMinYears,
        requiredMaxYears,
        summary: `${candidateYears} yrs experience vs ${requiredMinYears}+ yrs required.`,
      },
    };
  }

  if (requiredMaxYears !== null && candidateYears > requiredMaxYears) {
    const excess = candidateYears - requiredMaxYears;
    const score = Math.max(60, Math.round(100 - excess * 10));
    return {
      score,
      fit: {
        status: 'over_qualified',
        candidateYears,
        requiredMinYears,
        requiredMaxYears,
        summary: `${candidateYears} yrs experience (above ${requiredMinYears}–${requiredMaxYears} yrs target).`,
      },
    };
  }

  return {
    score: 100,
    fit: {
      status: 'strong_fit',
      candidateYears,
      requiredMinYears,
      requiredMaxYears,
      summary: `${candidateYears} yrs experience fits ${requiredMaxYears !== null ? `${requiredMinYears}–${requiredMaxYears}` : `${requiredMinYears}+`} yrs requirement.`,
    },
  };
}

function tokenize(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

export function computeDeterministicTextSimilarity(textA: string, textB: string): number {
  const tokensA = tokenize(textA);
  const tokensB = tokenize(textB);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }

  const denom = Math.sqrt(tokensA.size * tokensB.size);
  if (denom === 0) return 0;
  return Math.min(100, Math.round((intersection / denom) * 100));
}

function hasUsableEmbeddingPair(job: MatchableJob, candidate: MatchableCandidate): boolean {
  if (job.embeddingStatus && job.embeddingStatus !== 'ready') return false;
  if (candidate.embeddingStatus && candidate.embeddingStatus !== 'ready') return false;
  if (job.embeddingModel && candidate.embeddingModel && job.embeddingModel !== candidate.embeddingModel) {
    return false;
  }
  return Boolean(job.embedding && candidate.embedding);
}

/**
 * Scores a candidate against a job using hybrid (pgvector cosine + skill + experience)
 * or deterministic fallback when embeddings are unavailable, stale, or model-incompatible.
 * Availability, discoverability, and invitation preferences NEVER affect scores.
 */
export function scoreCandidateForJob(
  job: MatchableJob,
  candidate: MatchableCandidate,
  precomputedSemanticSimilarity?: number | null,
): MatchExplanation {
  const candidateAllSkills = [
    ...candidate.skills,
    ...(candidate.resumeHighlights?.skills ?? []),
  ];
  const skillMatch = computeSkillMatch(job.skillsRequired, candidateAllSkills);
  const expMatch = computeExperienceFit(
    job.experienceMinYears,
    job.experienceMaxYears,
    candidate.experience,
  );

  const embeddingsReady =
    (!job.embeddingStatus || job.embeddingStatus === 'ready') &&
    (!candidate.embeddingStatus || candidate.embeddingStatus === 'ready') &&
    (!job.embeddingModel ||
      !candidate.embeddingModel ||
      job.embeddingModel === candidate.embeddingModel);

  const completeness = computeProfileCompleteness(candidate);
  let rawCosineSimilarity: number | null = null;
  let semanticScore: number | null = null;
  let sparseNote: string | null = null;

  if (
    embeddingsReady &&
    typeof precomputedSemanticSimilarity === 'number' &&
    Number.isFinite(precomputedSemanticSimilarity)
  ) {
    rawCosineSimilarity = Math.round(Math.max(0, Math.min(1, precomputedSemanticSimilarity)) * 10000) / 10000;
    const calibrated = calibrateSemanticSimilarity(rawCosineSimilarity, 'candidateToJob');
    const damped = applySparseProfileDamping(calibrated, completeness);
    semanticScore = damped.score;
    sparseNote = damped.note;
  } else if (hasUsableEmbeddingPair(job, candidate)) {
    rawCosineSimilarity =
      Math.round(cosineSimilarity(job.embedding!, candidate.embedding!) * 10000) / 10000;
    const calibrated = calibrateSemanticSimilarity(rawCosineSimilarity, 'candidateToJob');
    const damped = applySparseProfileDamping(calibrated, completeness);
    semanticScore = damped.score;
    sparseNote = damped.note;
  }

  let matchScore: number;
  let mode: MatchMode;

  if (semanticScore !== null) {
    mode = 'hybrid';
    matchScore = Math.round(
      semanticScore * MATCH_WEIGHTS.semantic +
        skillMatch.score * MATCH_WEIGHTS.skill +
        expMatch.score * MATCH_WEIGHTS.experience,
    );
  } else {
    mode = 'deterministic';
    const jobText = buildJobCanonicalText(job);
    const candText = buildCandidateCanonicalText(candidate);
    const keywordScore = computeDeterministicTextSimilarity(jobText, candText);
    matchScore = Math.round(
      keywordScore * FALLBACK_MATCH_WEIGHTS.keyword +
        skillMatch.score * FALLBACK_MATCH_WEIGHTS.skill +
        expMatch.score * FALLBACK_MATCH_WEIGHTS.experience,
    );
  }

  const evidence: string[] = [];
  if (skillMatch.matchedSkills.length > 0) {
    evidence.push(`Matched skills: ${skillMatch.matchedSkills.join(', ')}`);
  }
  if (skillMatch.missingSkills.length > 0) {
    evidence.push(`Missing skills: ${skillMatch.missingSkills.slice(0, 5).join(', ')}`);
  }
  evidence.push(expMatch.fit.summary);
  if (semanticScore !== null) {
    evidence.push(`Calibrated semantic relevance: ${semanticScore}/100`);
    if (sparseNote) evidence.push(sparseNote);
  } else {
    evidence.push('Scored using deterministic skill & keyword fallback');
  }

  return {
    matchScore: Math.max(0, Math.min(100, matchScore)),
    mode,
    semanticScore,
    rawCosineSimilarity,
    profileCompleteness: completeness.score,
    skillScore: skillMatch.score,
    experienceScore: expMatch.score,
    matchedSkills: skillMatch.matchedSkills,
    missingSkills: skillMatch.missingSkills,
    experienceFit: expMatch.fit,
    evidence,
  };
}

const NEGATION_CUE_RX =
  /\b(?:no|not|never|without|lack|lacks|lacking|none|zero)\b(?:\s+[a-z0-9.+#/-]+){0,4}\s*$/i;

function hasAffirmativeEvidenceMatch(text: string, phrase: string): boolean {
  if (!text || !phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isPlainAlnum = /^[a-z0-9 ]+$/.test(phrase);
  const rx = isPlainAlnum
    ? new RegExp(`\\b${escaped}\\b`, 'gi')
    : new RegExp(`(?:^|\\s|[/(,])${escaped}(?=$|\\s|[)/,.])`, 'gi');

  // Split on sentence/clause boundaries so a negation in one clause does not bleed into another.
  const clauses = text.split(/[.;!?\n]+|,\s*(?:but|though|however)\b/i);
  for (const clause of clauses) {
    rx.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rx.exec(clause)) !== null) {
      const prefix = clause.slice(0, match.index);
      if (!NEGATION_CUE_RX.test(prefix)) {
        return true;
      }
    }
  }
  return false;
}

const CLOUD_TECH_MARKER_RX =
  /\b(?:google cloud|aws|azure|kubernetes|k8s|docker|terraform|devops|cloud infrastructure|cloud engineering|cloud native|bigquery|gke|app engine|cloud run|cloud functions|compute engine|sre)\b/i;
const CLINICAL_GCP_MARKER_RX =
  /\b(?:good clinical practice|clinical trial|clinical trials|clinical research|clinical data|irb|ethics submission|fda|dcgi|edc|patient recruitment|pharmacology|oncology|trial master file|regulatory documentation)\b/i;

function isLikelyClinicalGcp(rawSkill: string, contextText: string): boolean {
  if (normalizeSkill(rawSkill) !== 'gcp') return false;
  if (rawSkill.trim().toLowerCase().includes('google cloud')) return false;
  if (CLOUD_TECH_MARKER_RX.test(contextText)) return false;
  return CLINICAL_GCP_MARKER_RX.test(contextText);
}

function buildCandidateEvidenceText(candidate: MatchableCandidate): string {
  // Intentionally exclude experience[].title so job titles alone do not grant automatic skill credit.
  // Join with ". " so negation cues in one field do not bleed into a separate field.
  const parts: string[] = [candidate.summary];
  for (const exp of candidate.experience) {
    if (exp.description) parts.push(exp.description);
  }
  if (candidate.resumeHighlights) {
    parts.push(...(candidate.resumeHighlights.responsibilities ?? []));
    parts.push(...(candidate.resumeHighlights.projects ?? []));
    parts.push(...(candidate.resumeHighlights.achievements ?? []));
  }
  return parts.filter(Boolean).join('. ').toLowerCase();
}

function evidenceMentionsSkill(evidenceText: string, canonicalSkill: string): boolean {
  if (!evidenceText) return false;
  const variants = getSkillFilterVariants(canonicalSkill);
  return variants.some((variant) => hasAffirmativeEvidenceMatch(evidenceText, variant));
}

export interface CandidateQueryOptions {
  preferredLocation?: string | null;
}

/**
 * Scores a candidate against a recruiter's natural-language query for universal discovery.
 */
export function scoreCandidateForQuery(
  queryText: string,
  candidate: MatchableCandidate,
  requiredSkills: string[] = [],
  precomputedSemanticSimilarity?: number | null,
  options?: CandidateQueryOptions,
): Omit<MatchExplanation, 'experienceFit' | 'experienceScore'> & {
  experienceYears: number | null;
} {
  const { normalizedQuery } = normalizeSearchQuery(queryText);
  const effectiveQuery = normalizedQuery || queryText;

  const candidateAllSkills = [
    ...candidate.skills,
    ...(candidate.resumeHighlights?.skills ?? []),
  ];
  const experienceYears = estimateCandidateExperienceYears(candidate.experience);

  const preferredLoc = options?.preferredLocation?.trim() || null;
  const preferredLocationMatched =
    preferredLoc !== null && matchesLocationValue(candidate.location, preferredLoc);
  const applyPreferredLocationBoost = (baseScore: number, evidence: string[]): number => {
    if (!preferredLocationMatched) return baseScore;
    evidence.push(`Preferred location match: ${candidate.location}`);
    return Math.min(100, baseScore + 15);
  };

  const completeness = computeProfileCompleteness(candidate);
  let rawCosineSimilarity: number | null = null;
  let semanticScore: number | null = null;
  let sparseNote: string | null = null;
  if (
    typeof precomputedSemanticSimilarity === 'number' &&
    Number.isFinite(precomputedSemanticSimilarity)
  ) {
    rawCosineSimilarity =
      Math.round(Math.max(0, Math.min(1, precomputedSemanticSimilarity)) * 10000) / 10000;
    const calibrated = calibrateSemanticSimilarity(rawCosineSimilarity, 'queryToCandidate');
    const damped = applySparseProfileDamping(calibrated, completeness);
    semanticScore = damped.score;
    sparseNote = damped.note;
  }

  const candText = buildCandidateCanonicalText(candidate);
  const keywordScore = computeDeterministicTextSimilarity(effectiveQuery, candText);

  // When explicit structured Skills filters are passed, preserve strict required-skill matching (with alias normalization).
  if (requiredSkills.length > 0) {
    const skillMatch = computeSkillMatch(requiredSkills, candidateAllSkills);
    const mode: MatchMode = semanticScore !== null ? 'hybrid' : 'deterministic';
    const rawMatchScore =
      semanticScore !== null
        ? Math.round(semanticScore * 0.65 + skillMatch.score * 0.35)
        : Math.round(keywordScore * 0.6 + skillMatch.score * 0.4);

    const evidence: string[] = [];
    if (skillMatch.matchedSkills.length > 0) {
      evidence.push(`Matched skills: ${skillMatch.matchedSkills.join(', ')}`);
    }
    if (experienceYears !== null) {
      evidence.push(`${experienceYears} yrs recorded experience`);
    }
    if (semanticScore !== null) {
      evidence.push(`Calibrated semantic relevance: ${semanticScore}/100`);
      if (sparseNote) evidence.push(sparseNote);
    }
    const matchScore = applyPreferredLocationBoost(rawMatchScore, evidence);

    return {
      matchScore: Math.max(0, Math.min(100, matchScore)),
      mode,
      semanticScore,
      rawCosineSimilarity,
      profileCompleteness: completeness.score,
      skillScore: skillMatch.score,
      matchedSkills: skillMatch.matchedSkills,
      missingSkills: skillMatch.missingSkills,
      experienceYears,
      evidence,
    };
  }

  // Natural-language query path: extract domain concepts & explicit technologies instead of treating prose words as skills.
  const extracted = extractQueryRequirements(effectiveQuery);
  const candCanonicalToLabel = new Map<string, string>();
  for (const rawSkill of candidateAllSkills) {
    const trimmed = rawSkill.trim();
    const canonical = normalizeSkill(trimmed);
    if (canonical && !candCanonicalToLabel.has(canonical)) {
      candCanonicalToLabel.set(canonical, trimmed);
    }
  }
  const evidenceText = buildCandidateEvidenceText(candidate);
  const gcpContextText = `${candidateAllSkills.join(', ')}. ${evidenceText}`;

  const matchedSkills: string[] = [];
  const seenMatched = new Set<string>();
  const addMatchedSkill = (label: string) => {
    const key = label.trim().toLowerCase();
    if (key && !seenMatched.has(key)) {
      seenMatched.add(key);
      matchedSkills.push(label.trim());
    }
  };

  const evidence: string[] = [];
  const mode: MatchMode = semanticScore !== null ? 'hybrid' : 'deterministic';

  if (!extracted.hasExtractableRequirements) {
    // Purely descriptive NL query (no explicit tech/domain concepts): do not depress hybrid scores with synthetic 0% skill penalties.
    const baseScore = semanticScore !== null ? semanticScore : keywordScore;
    if (experienceYears !== null) {
      evidence.push(`${experienceYears} yrs recorded experience`);
    }
    if (semanticScore !== null) {
      evidence.push(`Calibrated semantic relevance: ${semanticScore}/100`);
      if (sparseNote) evidence.push(sparseNote);
    } else {
      evidence.push('Scored by semantic and profile text relevance');
    }
    const matchScore = applyPreferredLocationBoost(baseScore, evidence);

    return {
      matchScore: Math.max(0, Math.min(100, matchScore)),
      mode,
      semanticScore,
      rawCosineSimilarity,
      profileCompleteness: completeness.score,
      skillScore: 0,
      matchedSkills: [],
      missingSkills: [],
      experienceYears,
      evidence,
    };
  }

  let satisfiedWeight = 0;

  for (const reqCanonical of extracted.explicitSkills) {
    const directLabel = candCanonicalToLabel.get(reqCanonical);
    if (directLabel && !isLikelyClinicalGcp(directLabel, gcpContextText)) {
      satisfiedWeight += 1;
      addMatchedSkill(directLabel);
    } else if (
      !(reqCanonical === 'gcp' && isLikelyClinicalGcp('GCP', gcpContextText)) &&
      evidenceMentionsSkill(evidenceText, reqCanonical)
    ) {
      satisfiedWeight += 0.75;
      addMatchedSkill(reqCanonical);
    }
  }

  for (const concept of extracted.concepts) {
    const conceptCanonicalSet = new Set(concept.canonicalSkills.map(normalizeSkill));
    const conceptSkillLabels: string[] = [];
    for (const [canon, label] of candCanonicalToLabel.entries()) {
      if (concept.id === 'cloud' && isLikelyClinicalGcp(label, gcpContextText)) {
        continue;
      }
      if (conceptCanonicalSet.has(canon)) {
        conceptSkillLabels.push(label);
      }
    }

    if (conceptSkillLabels.length > 0) {
      satisfiedWeight += 1;
      for (const lbl of conceptSkillLabels) {
        addMatchedSkill(lbl);
      }
      evidence.push(`${concept.label}: ${conceptSkillLabels.slice(0, 4).join(', ')}`);
    } else if (
      concept.evidenceKeywords.some((kw) => {
        if (kw === 'gcp' && isLikelyClinicalGcp('GCP', gcpContextText)) return false;
        return hasAffirmativeEvidenceMatch(evidenceText, kw);
      })
    ) {
      satisfiedWeight += 0.75;
      evidence.push(`${concept.label} experience in profile summary/details`);
    }
  }

  const totalRequirements = extracted.explicitSkills.length + extracted.concepts.length;
  const skillScore = Math.min(100, Math.round((satisfiedWeight / totalRequirements) * 100));

  const baseMatchScore =
    semanticScore !== null
      ? Math.round(semanticScore * 0.65 + skillScore * 0.35)
      : Math.round(keywordScore * 0.35 + skillScore * 0.65);

  if (matchedSkills.length > 0 && evidence.length === 0) {
    evidence.push(`Matched skills: ${matchedSkills.join(', ')}`);
  }
  if (experienceYears !== null) {
    evidence.push(`${experienceYears} yrs recorded experience`);
  }
  if (semanticScore !== null) {
    evidence.push(`Calibrated semantic relevance: ${semanticScore}/100`);
    if (sparseNote) evidence.push(sparseNote);
  }
  const matchScore = applyPreferredLocationBoost(baseMatchScore, evidence);

  return {
    matchScore: Math.max(0, Math.min(100, matchScore)),
    mode,
    semanticScore,
    rawCosineSimilarity,
    profileCompleteness: completeness.score,
    skillScore,
    matchedSkills,
    missingSkills: [],
    experienceYears,
    evidence,
  };
}

export interface JobQueryMatchResult extends MatchExplanation {
  isRelevant: boolean;
}

function scoreFieldMatch(normalizedQuery: string, queryTokens: string[], fieldValue?: string | null): number {
  const normField = (fieldValue ?? '').trim().toLowerCase();
  if (!normField || !normalizedQuery) return 0;
  if (normField === normalizedQuery) return 100;
  if (normField.includes(normalizedQuery)) return 90;
  if (normField.length >= 2 && normalizedQuery.includes(normField)) return 85;
  if (queryTokens.length === 0) return 0;
  const fieldTokens = tokenize(normField);
  let hits = 0;
  for (const t of queryTokens) {
    if (fieldTokens.has(t)) hits++;
  }
  return hits > 0 ? Math.round((hits / queryTokens.length) * 80) : 0;
}

export interface JobQueryOptions {
  preferredLocation?: string | null;
}

/**
 * Scores a job against a user's search query using purely query-to-job relevance
 * (never candidate profile skills, experience, or location).
 */
export function scoreJobForQuery(
  queryText: string,
  job: MatchableJob,
  precomputedSemanticSimilarity?: number | null,
  options?: JobQueryOptions,
): JobQueryMatchResult {
  const { normalizedQuery: cleanQuery } = normalizeSearchQuery(queryText);
  const effectiveQuery = cleanQuery || queryText;
  const normalizedQuery = effectiveQuery.trim().toLowerCase();
  const parsedTokens = Array.from(tokenize(effectiveQuery));
  const queryTokens = parsedTokens.length > 0 ? parsedTokens : normalizedQuery ? [normalizedQuery] : [];
  const queryTokenSet = new Set(queryTokens);
  const canonicalQueryTokenSet = new Set(queryTokens.map(normalizeSkill));
  const extractedConcepts = extractQueryRequirements(effectiveQuery).concepts;

  const companyScore = scoreFieldMatch(normalizedQuery, queryTokens, job.companyName);
  const titleScore = scoreFieldMatch(normalizedQuery, queryTokens, job.title);
  const industryScore = scoreFieldMatch(normalizedQuery, queryTokens, job.industry);
  const directLocationScore = Math.max(
    scoreFieldMatch(normalizedQuery, queryTokens, job.location),
    scoreFieldMatch(normalizedQuery, queryTokens, job.workMode),
  );
  const aliasLocationMatched = queryTokens.some((t) => matchesLocationValue(job.location, t));
  const locationScore = Math.max(directLocationScore, aliasLocationMatched ? 85 : 0);

  const matchedSkills: string[] = [];
  const seenJobSkills = new Set<string>();
  const addJobMatchedSkill = (label: string) => {
    const trimmed = label.trim();
    const key = trimmed.toLowerCase();
    if (trimmed && !seenJobSkills.has(key)) {
      seenJobSkills.add(key);
      matchedSkills.push(trimmed);
    }
  };

  for (const rawSkill of job.skillsRequired) {
    const canonSkill = normalizeSkill(rawSkill);
    if (!canonSkill) continue;
    const rawNorm = rawSkill.trim().toLowerCase();
    if (
      canonicalQueryTokenSet.has(canonSkill) ||
      queryTokenSet.has(rawNorm) ||
      (canonSkill.length >= 2 && normalizedQuery.includes(canonSkill)) ||
      (rawNorm.length >= 2 && normalizedQuery.includes(rawNorm))
    ) {
      addJobMatchedSkill(rawSkill);
    }
  }

  const jobContentText = `${job.title}. ${job.description}`.toLowerCase();
  const jobGcpContextText = `${job.skillsRequired.join(', ')}. ${jobContentText}`;
  let matchedConceptsCount = 0;
  let conceptSkillScoreSum = 0;
  let hasDomainEvidence = false;
  const conceptEvidenceNotes: string[] = [];

  for (const concept of extractedConcepts) {
    const conceptCanonicalSet = new Set(concept.canonicalSkills.map(normalizeSkill));
    const conceptMatchedSkills: string[] = [];
    for (const rawSkill of job.skillsRequired) {
      if (concept.id === 'cloud' && isLikelyClinicalGcp(rawSkill, jobGcpContextText)) {
        continue;
      }
      if (conceptCanonicalSet.has(normalizeSkill(rawSkill))) {
        conceptMatchedSkills.push(rawSkill.trim());
        addJobMatchedSkill(rawSkill);
      }
    }

    const keywordHits = concept.evidenceKeywords.filter((kw) => {
      if (kw === 'gcp' && isLikelyClinicalGcp('GCP', jobGcpContextText)) return false;
      return hasAffirmativeEvidenceMatch(jobContentText, kw);
    });

    if (conceptMatchedSkills.length > 0) {
      hasDomainEvidence = true;
      matchedConceptsCount++;
      const totalJobSkills = Math.max(1, job.skillsRequired.length);
      const ratio = conceptMatchedSkills.length / totalJobSkills;
      const countFactor = Math.min(conceptMatchedSkills.length, 3) / 3;
      const fit = Math.min(1, ratio * 0.75 + countFactor * 0.25);
      conceptSkillScoreSum += fit;
      conceptEvidenceNotes.push(
        `${concept.label} skills: ${conceptMatchedSkills.slice(0, 5).join(', ')}`,
      );
    } else if (keywordHits.length > 0) {
      hasDomainEvidence = true;
      matchedConceptsCount++;
      conceptSkillScoreSum += 0.55;
      conceptEvidenceNotes.push(`${concept.label} evidence in job description`);
    }
  }

  let skillScore: number;
  if (extractedConcepts.length > 0) {
    skillScore =
      matchedConceptsCount > 0
        ? Math.min(100, Math.round((conceptSkillScoreSum / extractedConcepts.length) * 100))
        : 0;
  } else {
    skillScore =
      matchedSkills.length > 0
        ? Math.min(
            100,
            Math.round(
              (matchedSkills.length / Math.max(1, Math.min(job.skillsRequired.length, queryTokens.length))) * 100,
            ),
          )
        : 0;
  }

  const canonicalJobText = buildJobCanonicalText(job);
  const jobTokens = tokenize(canonicalJobText);
  const matchedJobTokens = queryTokens.filter((t) => jobTokens.has(t));
  const coverageScore =
    queryTokens.length > 0 ? Math.round((matchedJobTokens.length / queryTokens.length) * 100) : 0;
  const textSim = computeDeterministicTextSimilarity(effectiveQuery, canonicalJobText);

  const isDomainQuery = extractedConcepts.length > 0 && companyScore < 70;
  // For broad domain queries (e.g. "software engineering jobs"), ignore company industry
  // alone so non-engineering roles (e.g. HR Manager) at a software company are not inflated.
  const effectiveIndustryScore = isDomainQuery ? 0 : industryScore;
  const bestField = Math.max(
    companyScore,
    titleScore,
    skillScore,
    effectiveIndustryScore,
    locationScore,
  );
  const lexicalScore = isDomainQuery
    ? skillScore
    : Math.min(100, Math.round(Math.max(bestField, coverageScore * 0.85, textSim)));

  const jobEmbeddingReady = !job.embeddingStatus || job.embeddingStatus === 'ready';
  const rawCosineSimilarity =
    jobEmbeddingReady &&
    typeof precomputedSemanticSimilarity === 'number' &&
    Number.isFinite(precomputedSemanticSimilarity)
      ? Math.round(Math.max(0, Math.min(1, precomputedSemanticSimilarity)) * 10000) / 10000
      : null;
  const semanticScore =
    rawCosineSimilarity !== null
      ? calibrateSemanticSimilarity(rawCosineSimilarity, 'queryToJob')
      : null;

  let mode: MatchMode;
  let baseMatchScore: number;

  if (semanticScore !== null) {
    mode = 'hybrid';
    const base = Math.round(semanticScore * 0.65 + lexicalScore * 0.35);
    if (companyScore >= 85) {
      baseMatchScore = Math.max(base, Math.round(semanticScore * 0.35 + companyScore * 0.65));
    } else if (titleScore >= 85) {
      baseMatchScore = Math.max(base, Math.round(semanticScore * 0.45 + titleScore * 0.55));
    } else {
      baseMatchScore = base;
    }
  } else {
    mode = 'deterministic';
    baseMatchScore = isDomainQuery
      ? skillScore
      : Math.min(
          100,
          Math.round(Math.max(bestField * 0.85 + coverageScore * 0.15, coverageScore * 0.65 + textSim * 0.35)),
        );
  }

  const preferredLoc = options?.preferredLocation?.trim() || null;
  const preferredLocationMatched =
    preferredLoc !== null && matchesLocationValue(job.location, preferredLoc);
  const matchScore = preferredLocationMatched ? Math.min(100, baseMatchScore + 15) : baseMatchScore;

  // Generic single-word hits (e.g. "management", "developer", "research") must NOT act as
  // independent proof of domain relevance — semantic relevance establishes domain fit, while
  // explicit company/title/location/skill matches and domain-specific tokens provide corroboration.
  const specificMatchedTokens = matchedJobTokens.filter((t) => !GENERIC_ROLE_TOKENS.has(t));
  const hasExplicitEntityMatch =
    companyScore >= 70 ||
    titleScore >= 70 ||
    effectiveIndustryScore >= 70 ||
    locationScore >= 70 ||
    matchedSkills.length > 0;
  const hasSpecificLexicalMatch =
    specificMatchedTokens.length > 0 &&
    (semanticScore === null || semanticScore >= 20 || specificMatchedTokens.length >= 2);
  const hasSemanticMatch =
    semanticScore !== null && semanticScore >= QUERY_TO_JOB_SEMANTIC_RELEVANCE_MIN;

  const hasDomainEvidenceWithSemanticSupport =
    hasDomainEvidence &&
    (semanticScore === null || semanticScore >= QUERY_TO_JOB_SEMANTIC_RELEVANCE_MIN);

  const hasStrongSemanticDomainMatch =
    semanticScore !== null && semanticScore >= STRONG_SEMANTIC_DOMAIN_MIN;

  // For explicit domain queries:
  // - In hybrid mode, broad domain evidence (e.g. a single shared skill like Python) MUST have
  //   at least baseline calibrated semantic support (>= 48) so weakly related roles cannot sneak
  //   in. Roles with strong calibrated semantic relevance (>= 60) are admitted even when their
  //   skills are absent from DOMAIN_CONCEPT_MAP (e.g. Embedded Firmware Engineer).
  // - In deterministic fallback (no embeddings), behavior is unchanged: explicit domain evidence
  //   is required.
  const isRelevant = isDomainQuery
    ? semanticScore === null
      ? hasDomainEvidence
      : hasDomainEvidenceWithSemanticSupport || hasStrongSemanticDomainMatch
    : hasExplicitEntityMatch || hasSpecificLexicalMatch || hasSemanticMatch;

  const evidence: string[] = [];
  if (companyScore >= 70 && job.companyName) {
    evidence.push(`Company match: ${job.companyName}`);
  }
  if (titleScore >= 70) {
    evidence.push(`Title match: ${job.title}`);
  }
  if (conceptEvidenceNotes.length > 0) {
    evidence.push(...conceptEvidenceNotes);
  } else if (hasStrongSemanticDomainMatch && isDomainQuery && !hasDomainEvidence) {
    evidence.push('Relevant via strong semantic similarity (skills outside predefined domain map)');
  } else if (matchedSkills.length > 0) {
    evidence.push(`Matched query skills: ${matchedSkills.join(', ')}`);
  }
  if (preferredLocationMatched) {
    evidence.push(`Preferred location match: ${job.location}`);
  }
  if (semanticScore !== null) {
    evidence.push(`Calibrated semantic relevance: ${semanticScore}/100`);
  } else {
    evidence.push('Scored using deterministic query matching');
  }

  return {
    matchScore: Math.max(0, Math.min(100, matchScore)),
    mode,
    semanticScore,
    rawCosineSimilarity,
    skillScore,
    experienceScore: 0,
    matchedSkills,
    missingSkills: [],
    experienceFit: {
      status: 'unspecified',
      candidateYears: null,
      requiredMinYears: job.experienceMinYears,
      requiredMaxYears: job.experienceMaxYears,
      summary: 'Query relevance scoring',
    },
    evidence,
    isRelevant,
  };
}
