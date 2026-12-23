import { ilike, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { EMBEDDING_DIMENSIONS, toPgVectorLiteral } from '../services/embedding.service.js';
import { getLocationFilterMatchers } from '../services/query-normalization.service.js';

/**
 * Builds an exact SQL cosine similarity expression `1 - (embedding <=> $vec)` computed in
 * PostgreSQL so Node.js never transfers full 768-float embedding arrays for candidate/job lists.
 * Returns NULL when no reference vector is available, status is not 'ready', model mismatches,
 * or the stored embedding is NULL. Does NOT use ANN / HNSW top-K filtering.
 */
export function buildExactCosineSimilaritySql(
  embeddingColumn: AnyPgColumn,
  embeddingStatusColumn: AnyPgColumn,
  embeddingModelColumn: AnyPgColumn,
  referenceVector: number[] | null,
  expectedModel: string | null,
): SQL<number | null> {
  if (!referenceVector || !expectedModel || referenceVector.length !== EMBEDDING_DIMENSIONS) {
    return sql<number | null>`NULL`;
  }
  const vecLiteral = toPgVectorLiteral(referenceVector);
  return sql<number | null>`CASE
    WHEN ${embeddingStatusColumn} = 'ready'
     AND ${embeddingModelColumn} = ${expectedModel}
     AND ${embeddingColumn} IS NOT NULL
    THEN (1 - (${embeddingColumn} <=> ${vecLiteral}::vector))::float8
    ELSE NULL
  END`;
}

/**
 * Builds a Drizzle SQL condition matching a location column against country/state/city
 * synonyms and hierarchical child locations, using word boundaries for short abbreviations.
 */
export function buildLocationSqlCondition(column: AnyPgColumn, locationText: string): SQL | null {
  const { ilikeTerms, wordBoundaryTerms } = getLocationFilterMatchers(locationText);
  const parts: SQL[] = ilikeTerms.map((term) => ilike(column, `%${term}%`));

  for (const wb of wordBoundaryTerms) {
    const escaped = wb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    parts.push(sql`${column} ~* ${`\\m${escaped}\\M`}`);
  }

  if (parts.length === 0) return null;
  return or(...parts) ?? null;
}
