import type { EducationEntry, ExperienceEntry } from '../db/schema.js';

export type MergeOperation = 'replace' | 'append';

export function normalizeSkill(skill: string): string {
  return skill.trim();
}

export function dedupeSkills(skills: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of skills) {
    const cleaned = normalizeSkill(raw);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

export function mergeSkills(
  existing: string[],
  incoming: string[],
  operation: MergeOperation,
): { merged: string[]; skippedDuplicates: number; changed: boolean } {
  if (operation === 'replace') {
    const merged = dedupeSkills(incoming);
    const changed =
      merged.length !== existing.length ||
      merged.some((item, idx) => item !== existing[idx]);
    return { merged, skippedDuplicates: Math.max(0, incoming.length - merged.length), changed };
  }

  const base = dedupeSkills(existing);
  const seen = new Set(base.map((s) => s.toLowerCase()));
  const merged = [...base];
  let skippedDuplicates = 0;

  for (const raw of incoming) {
    const cleaned = normalizeSkill(raw);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(key);
    merged.push(cleaned);
  }

  const changed =
    merged.length !== existing.length || merged.some((item, idx) => item !== existing[idx]);
  return { merged, skippedDuplicates, changed };
}

export function normalizeExperienceEntry(entry: ExperienceEntry): ExperienceEntry {
  return {
    company: entry.company.trim(),
    title: entry.title.trim(),
    startDate: entry.startDate.trim(),
    endDate: (entry.endDate ?? '').trim(),
    description: (entry.description ?? '').trim(),
  };
}

export function getExperienceKey(entry: ExperienceEntry): string {
  const n = normalizeExperienceEntry(entry);
  return JSON.stringify([n.company, n.title, n.startDate, n.endDate ?? '', n.description ?? '']);
}

export function mergeExperienceEntries(
  existing: ExperienceEntry[],
  incoming: ExperienceEntry[],
  operation: MergeOperation,
): { merged: ExperienceEntry[]; skippedDuplicates: number; changed: boolean } {
  const normalizedExisting = existing.map(normalizeExperienceEntry);
  const normalizedIncoming = incoming.map(normalizeExperienceEntry);

  const seen = new Set<string>();
  const merged: ExperienceEntry[] = [];
  let skippedDuplicates = 0;

  const seed = operation === 'append' ? normalizedExisting : [];
  for (const item of seed) {
    const key = getExperienceKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }

  for (const item of normalizedIncoming) {
    const key = getExperienceKey(item);
    if (seen.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(key);
    merged.push(item);
  }

  const changed =
    merged.length !== existing.length ||
    merged.some((item, idx) => getExperienceKey(item) !== getExperienceKey(existing[idx]));
  return { merged, skippedDuplicates, changed };
}

export function normalizeEducationEntry(entry: EducationEntry): EducationEntry {
  return {
    institution: entry.institution.trim(),
    degree: entry.degree.trim(),
    fieldOfStudy: (entry.fieldOfStudy ?? '').trim(),
    startYear: entry.startYear.trim(),
    endYear: (entry.endYear ?? '').trim(),
  };
}

export function getEducationKey(entry: EducationEntry): string {
  const n = normalizeEducationEntry(entry);
  return JSON.stringify([n.institution, n.degree, n.fieldOfStudy ?? '', n.startYear, n.endYear ?? '']);
}

export function mergeEducationEntries(
  existing: EducationEntry[],
  incoming: EducationEntry[],
  operation: MergeOperation,
): { merged: EducationEntry[]; skippedDuplicates: number; changed: boolean } {
  const normalizedExisting = existing.map(normalizeEducationEntry);
  const normalizedIncoming = incoming.map(normalizeEducationEntry);

  const seen = new Set<string>();
  const merged: EducationEntry[] = [];
  let skippedDuplicates = 0;

  const seed = operation === 'append' ? normalizedExisting : [];
  for (const item of seed) {
    const key = getEducationKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }

  for (const item of normalizedIncoming) {
    const key = getEducationKey(item);
    if (seen.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(key);
    merged.push(item);
  }

  const changed =
    merged.length !== existing.length ||
    merged.some((item, idx) => getEducationKey(item) !== getEducationKey(existing[idx]));
  return { merged, skippedDuplicates, changed };
}
