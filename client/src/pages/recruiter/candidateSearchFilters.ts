export interface CandidateSearchFilters {
  q: string;
  skills: string;
  location: string;
  minExp: string;
  maxExp: string;
  availability: '' | 'actively_looking' | 'open_to_opportunities';
}

export const DEFAULT_CANDIDATE_SEARCH_FILTERS: CandidateSearchFilters = {
  q: '',
  skills: '',
  location: '',
  minExp: '',
  maxExp: '',
  availability: '',
};

export interface CandidateSearchRequestParams {
  q: string;
  skills: string;
  location: string;
  minExp: number | undefined;
  maxExp: number | undefined;
  availability: '' | 'actively_looking' | 'open_to_opportunities';
  page: number;
  limit: number;
}

export function buildCandidateSearchParams(
  filters: CandidateSearchFilters,
  targetPage: number,
  limit = 20,
): CandidateSearchRequestParams {
  return {
    q: filters.q,
    skills: filters.skills,
    location: filters.location,
    minExp: filters.minExp.trim() ? Number.parseInt(filters.minExp, 10) : undefined,
    maxExp: filters.maxExp.trim() ? Number.parseInt(filters.maxExp, 10) : undefined,
    availability: filters.availability,
    page: targetPage,
    limit,
  };
}

export function getResetDiscoveryState<T>(): {
  filters: CandidateSearchFilters;
  candidates: T[];
  page: number;
  totalPages: number;
  total: number;
  error: string | null;
  requestParams: CandidateSearchRequestParams;
} {
  const filters = { ...DEFAULT_CANDIDATE_SEARCH_FILTERS };
  return {
    filters,
    candidates: [],
    page: 1,
    totalPages: 1,
    total: 0,
    error: null,
    requestParams: buildCandidateSearchParams(filters, 1, 20),
  };
}
