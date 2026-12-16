export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
  };
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api';

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${API_BASE_URL.replace(/\/$/, '')}${normalizedPath}`;

  const response = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
    ...init,
  });

  const payload = (await response.json().catch(() => null)) as
    | ApiSuccessResponse<T>
    | ApiErrorResponse
    | null;

  if (!response.ok || !payload || !payload.success) {
    const message =
      payload && !payload.success ? payload.error.message : `Request failed (${response.status})`;
    const code = payload && !payload.success ? payload.error.code : 'HTTP_ERROR';
    throw new ApiClientError(message, response.status, code);
  }

  return payload.data;
}

export interface HealthStatus {
  status: string;
  service: string;
  environment: string;
  timestamp: string;
  uptimeSeconds: number;
}

export function fetchHealth(): Promise<HealthStatus> {
  return apiRequest<HealthStatus>('/health');
}

export type AuthRole = 'candidate' | 'recruiter';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: AuthRole;
  createdAt: string;
}

export interface RegisterPayload {
  fullName: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
  portalRole?: AuthRole;
}

export async function registerCandidate(payload: RegisterPayload): Promise<AuthUser> {
  const data = await apiRequest<{ user: AuthUser }>('/auth/candidate/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.user;
}

export async function registerRecruiter(payload: RegisterPayload): Promise<AuthUser> {
  const data = await apiRequest<{ user: AuthUser }>('/auth/recruiter/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.user;
}

export async function loginUser(payload: LoginPayload): Promise<AuthUser> {
  const data = await apiRequest<{ user: AuthUser }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.user;
}

export async function logoutUser(): Promise<void> {
  await apiRequest<{ message: string }>('/auth/logout', {
    method: 'POST',
  });
}

export async function fetchCurrentUser(): Promise<AuthUser> {
  const data = await apiRequest<{ user: AuthUser }>('/auth/me');
  return data.user;
}

export interface EducationEntry {
  institution: string;
  degree: string;
  fieldOfStudy?: string;
  startYear: string;
  endYear?: string;
}

export interface ExperienceEntry {
  company: string;
  title: string;
  startDate: string;
  endDate?: string;
  description?: string;
}

export interface CandidateProfile {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  location: string;
  summary: string;
  skills: string[];
  education: EducationEntry[];
  experience: ExperienceEntry[];
  resumeUrl: string | null;
  portfolioUrl: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CandidateProfilePayload {
  fullName: string;
  phone?: string | null;
  location: string;
  summary: string;
  skills: string[];
  education: EducationEntry[];
  experience: ExperienceEntry[];
  resumeUrl?: string | null;
  portfolioUrl?: string | null;
  linkedinUrl?: string | null;
  githubUrl?: string | null;
}

export interface RecruiterProfile {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  designation: string;
  linkedinUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecruiterProfilePayload {
  fullName: string;
  phone?: string | null;
  designation: string;
  linkedinUrl?: string | null;
}

export type CompanyMemberRole = 'admin' | 'member';
export type CompanyMemberStatus = 'pending' | 'active' | 'rejected';

export interface Company {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  industry: string;
  description: string;
  websiteUrl: string | null;
  linkedinUrl: string | null;
  headquarters: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompanySearchItem {
  id: string;
  name: string;
  slug: string;
  industry: string;
  headquarters: string | null;
  logoUrl: string | null;
  websiteUrl: string | null;
}

export interface CompanyMembership {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  role: CompanyMemberRole;
  status: CompanyMemberStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyMemberItem {
  id: string;
  userId: string;
  role: CompanyMemberRole;
  status: CompanyMemberStatus;
  createdAt: string;
  updatedAt: string;
  fullName: string;
  email: string;
  designation: string | null;
}

export interface CompanyInputPayload {
  name: string;
  industry: string;
  description: string;
  websiteUrl?: string | null;
  linkedinUrl?: string | null;
  logoUrl?: string | null;
  headquarters?: string | null;
}

export function fetchMyCandidateProfile(): Promise<{
  user: Pick<AuthUser, 'id' | 'email' | 'fullName' | 'role'>;
  profile: CandidateProfile | null;
}> {
  return apiRequest('/profiles/candidate/me');
}

export function saveMyCandidateProfile(payload: CandidateProfilePayload): Promise<{
  user: Pick<AuthUser, 'id' | 'email' | 'fullName' | 'role'>;
  profile: CandidateProfile;
}> {
  return apiRequest('/profiles/candidate/me', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function fetchMyRecruiterProfile(): Promise<{
  user: Pick<AuthUser, 'id' | 'email' | 'fullName' | 'role'>;
  profile: RecruiterProfile | null;
}> {
  return apiRequest('/profiles/recruiter/me');
}

export function saveMyRecruiterProfile(payload: RecruiterProfilePayload): Promise<{
  user: Pick<AuthUser, 'id' | 'email' | 'fullName' | 'role'>;
  profile: RecruiterProfile;
}> {
  return apiRequest('/profiles/recruiter/me', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function searchCompanies(query: string): Promise<{ companies: CompanySearchItem[] }> {
  const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  return apiRequest(`/companies/search${qs}`);
}

export function fetchMyCompany(): Promise<{
  membership: CompanyMembership | null;
  company: Company | null;
}> {
  return apiRequest('/companies/me');
}

export function createCompany(payload: CompanyInputPayload): Promise<{
  company: Company;
  membership: CompanyMembership;
}> {
  return apiRequest('/companies', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function joinCompany(companyId: string): Promise<{
  membership: CompanyMembership;
}> {
  return apiRequest(`/companies/${companyId}/join`, {
    method: 'POST',
  });
}

export function updateCompany(
  companyId: string,
  payload: CompanyInputPayload,
): Promise<{ company: Company }> {
  return apiRequest(`/companies/${companyId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function fetchCompanyMembers(
  companyId: string,
): Promise<{ members: CompanyMemberItem[] }> {
  return apiRequest(`/companies/${companyId}/members`);
}

export function processCompanyMember(
  companyId: string,
  memberId: string,
  action: 'approve' | 'reject',
): Promise<{ member: CompanyMemberItem }> {
  return apiRequest(`/companies/${companyId}/members/${memberId}`, {
    method: 'PATCH',
    body: JSON.stringify({ action }),
  });
}
