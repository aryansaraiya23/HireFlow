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

export type CandidateAvailability =
  | 'actively_looking'
  | 'open_to_opportunities'
  | 'not_looking';

export interface CandidateAvailabilitySettings {
  availability: CandidateAvailability;
  isDiscoverable: boolean;
  allowInvitations: boolean;
  availabilityUpdatedAt: string;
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
  availability: CandidateAvailability;
  isDiscoverable: boolean;
  allowInvitations: boolean;
  availabilityUpdatedAt: string;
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

export function removeCompanyMember(
  companyId: string,
  memberId: string,
): Promise<{ removedMemberId: string }> {
  return apiRequest(`/companies/${companyId}/members/${memberId}`, {
    method: 'DELETE',
  });
}

export type JobStatus = 'draft' | 'open' | 'closed';
export type WorkMode = 'onsite' | 'remote' | 'hybrid';
export type EmploymentType = 'full_time' | 'part_time' | 'internship' | 'contract';

export interface JobInputPayload {
  title: string;
  description: string;
  location: string;
  workMode: WorkMode;
  employmentType: EmploymentType;
  experienceMinYears: number;
  experienceMaxYears?: number | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string;
  totalVacancies: number;
  skillsRequired: string[];
}

export interface CompanyJobItem {
  id: string;
  companyId: string;
  createdByUserId: string | null;
  title: string;
  description: string;
  location: string;
  workMode: WorkMode;
  employmentType: EmploymentType;
  experienceMinYears: number;
  experienceMaxYears: number | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  totalVacancies: number;
  skillsRequired: string[];
  status: JobStatus;
  publishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  applicantCount: number;
}

export interface MatchExperienceFit {
  status: 'strong_fit' | 'under_qualified' | 'over_qualified' | 'unspecified';
  candidateYears: number | null;
  requiredMinYears: number;
  requiredMaxYears: number | null;
  summary: string;
}

export interface MatchExplanation {
  matchScore: number;
  mode: 'hybrid' | 'deterministic';
  semanticScore: number | null;
  rawCosineSimilarity?: number | null;
  profileCompleteness?: number;
  skillScore: number;
  experienceScore?: number;
  matchedSkills: string[];
  missingSkills: string[];
  experienceFit?: MatchExperienceFit;
  experienceYears?: number | null;
  evidence: string[];
}

export interface JobSearchItem {
  id: string;
  title: string;
  description: string;
  location: string;
  workMode: WorkMode;
  employmentType: EmploymentType;
  experienceMinYears: number;
  experienceMaxYears: number | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  totalVacancies: number;
  skillsRequired: string[];
  status: JobStatus;
  publishedAt: string | null;
  createdAt: string;
  match?: MatchExplanation;
  company: {
    id: string;
    name: string;
    slug: string;
    industry: string;
    logoUrl: string | null;
    headquarters: string | null;
    isVerified?: boolean;
  };
}

export interface JobDetail extends JobSearchItem {
  companyId: string;
  closedAt: string | null;
  company: JobSearchItem['company'] & {
    description: string;
    websiteUrl: string | null;
    linkedinUrl: string | null;
  };
}

export interface SearchJobsParams {
  q?: string;
  location?: string;
  workMode?: WorkMode | '';
  employmentType?: EmploymentType | '';
  skill?: string;
  minExp?: number;
  maxExp?: number;
  mode?: 'keyword' | 'semantic';
  page?: number;
  limit?: number;
}

export type ApplicationStatus =
  | 'applied'
  | 'shortlisted'
  | 'interviewing'
  | 'offered'
  | 'rejected'
  | 'withdrawn';

export interface UploadedResumeSummary {
  id: string;
  originalFilename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ResumeMetadata {
  id: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  createdAt: string;
}

export interface CandidateApplicationItem {
  id: string;
  jobId: string;
  status: ApplicationStatus;
  version: number;
  coverNote: string | null;
  resumeUrlSnapshot: string | null;
  uploadedResume?: UploadedResumeSummary | null;
  appliedAt: string;
  updatedAt: string;
  job: {
    id: string;
    title: string;
    location: string;
    workMode: WorkMode;
    employmentType: EmploymentType;
    status: JobStatus;
  };
  company: {
    id: string;
    name: string;
    slug: string;
    industry: string;
  };
}

export interface JobApplicantItem {
  applicationId: string;
  status: ApplicationStatus;
  version: number;
  coverNote: string | null;
  resumeUrlSnapshot: string | null;
  uploadedResume?: UploadedResumeSummary | null;
  appliedAt: string;
  candidateUserId: string;
  fullName: string;
  email: string;
  phone: string | null;
  location: string | null;
  summary: string | null;
  skills: string[] | null;
  portfolioUrl: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  match?: MatchExplanation;
}

export function searchJobs(params: SearchJobsParams = {}): Promise<{
  jobs: JobSearchItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.location?.trim()) qs.set('location', params.location.trim());
  if (params.workMode) qs.set('workMode', params.workMode);
  if (params.employmentType) qs.set('employmentType', params.employmentType);
  if (params.skill?.trim()) qs.set('skill', params.skill.trim());
  if (params.minExp !== undefined) qs.set('minExp', String(params.minExp));
  if (params.maxExp !== undefined) qs.set('maxExp', String(params.maxExp));
  if (params.mode) qs.set('mode', params.mode);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiRequest(`/jobs${query ? `?${query}` : ''}`);
}

export function fetchJobDetail(jobId: string): Promise<{ job: JobDetail; hasApplied: boolean }> {
  return apiRequest(`/jobs/${jobId}`);
}

export function fetchMyCompanyJobs(): Promise<{ jobs: CompanyJobItem[] }> {
  return apiRequest('/jobs/company/me');
}

export function createJob(payload: JobInputPayload): Promise<{ job: CompanyJobItem }> {
  return apiRequest('/jobs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateJob(
  jobId: string,
  payload: JobInputPayload,
): Promise<{ job: CompanyJobItem }> {
  return apiRequest(`/jobs/${jobId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function publishJob(jobId: string): Promise<{ job: CompanyJobItem }> {
  return apiRequest(`/jobs/${jobId}/publish`, {
    method: 'PATCH',
  });
}

export function closeJob(jobId: string): Promise<{ job: CompanyJobItem }> {
  return apiRequest(`/jobs/${jobId}/close`, {
    method: 'PATCH',
  });
}

export function fetchJobApplications(
  jobId: string,
  params: { sortBy?: 'appliedAt' | 'matchScore' | 'status'; order?: 'asc' | 'desc' } = {},
): Promise<{
  job: { id: string; title: string; status: JobStatus };
  applications: JobApplicantItem[];
}> {
  const qs = new URLSearchParams();
  if (params.sortBy) qs.set('sortBy', params.sortBy);
  if (params.order) qs.set('order', params.order);
  const query = qs.toString();
  return apiRequest(`/jobs/${jobId}/applications${query ? `?${query}` : ''}`);
}

export function applyToJob(
  jobId: string,
  coverNote?: string | null,
): Promise<{ application: { id: string; jobId: string; status: ApplicationStatus; version: number } }> {
  return apiRequest('/applications', {
    method: 'POST',
    body: JSON.stringify({ jobId, coverNote: coverNote ?? null }),
  });
}

export function fetchMyApplications(): Promise<{ applications: CandidateApplicationItem[] }> {
  return apiRequest('/applications/me');
}

export interface ApplicationHistoryEntry {
  id: string;
  applicationId: string;
  previousStatus: ApplicationStatus | null;
  newStatus: ApplicationStatus;
  note: string | null;
  createdAt: string;
  changedBy: {
    id: string;
    fullName: string;
    role: AuthRole | null;
  } | null;
}

export function updateApplicationStatus(
  applicationId: string,
  payload: {
    status: 'shortlisted' | 'interviewing' | 'offered' | 'rejected';
    expectedVersion: number;
    note?: string | null;
  },
): Promise<{
  application: { id: string; status: ApplicationStatus; version: number; updatedAt: string };
  historyEntry: ApplicationHistoryEntry;
}> {
  return apiRequest(`/applications/${applicationId}/status`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function withdrawApplication(
  applicationId: string,
  payload: { expectedVersion: number; note?: string | null },
): Promise<{
  application: { id: string; status: ApplicationStatus; version: number; updatedAt: string };
  historyEntry: ApplicationHistoryEntry;
}> {
  return apiRequest(`/applications/${applicationId}/withdraw`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchApplicationHistory(
  applicationId: string,
): Promise<{ history: ApplicationHistoryEntry[] }> {
  return apiRequest(`/applications/${applicationId}/history`);
}

export function deleteJob(jobId: string): Promise<{ deletedJobId: string }> {
  return apiRequest(`/jobs/${jobId}`, {
    method: 'DELETE',
  });
}

export interface CompanyDirectoryItem {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  industry: string;
  description: string;
  websiteUrl: string | null;
  linkedinUrl: string | null;
  headquarters: string | null;
  isVerified: boolean;
  openJobsCount: number;
}

export interface ActiveRecruiterPublic {
  userId: string;
  fullName: string;
  role: CompanyMemberRole;
  designation: string | null;
  linkedinUrl: string | null;
}

export interface CompanyDirectoryDetail {
  company: Company & { isVerified: boolean };
  openJobs: Array<{
    id: string;
    title: string;
    location: string;
    workMode: WorkMode;
    employmentType: EmploymentType;
    experienceMinYears: number;
    experienceMaxYears: number | null;
    salaryMin: number | null;
    salaryMax: number | null;
    salaryCurrency: string;
    totalVacancies: number;
    skillsRequired: string[];
    publishedAt: string | null;
  }>;
  activeRecruiters: ActiveRecruiterPublic[];
}

export function browseCompanies(params: {
  q?: string;
  industry?: string;
  location?: string;
  page?: number;
  limit?: number;
} = {}): Promise<{
  companies: CompanyDirectoryItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.industry?.trim()) qs.set('industry', params.industry.trim());
  if (params.location?.trim()) qs.set('location', params.location.trim());
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiRequest(`/companies${query ? `?${query}` : ''}`);
}

export function fetchCompanyDirectoryDetail(
  companyIdOrSlug: string,
): Promise<CompanyDirectoryDetail> {
  return apiRequest(`/companies/${encodeURIComponent(companyIdOrSlug)}`);
}

export interface EligibleAdminTarget {
  userId: string;
  role: CompanyMemberRole;
  fullName: string;
  email: string;
  designation: string | null;
}

export interface AccountDeletionStatus {
  requiresAdminTransfer: boolean;
  companyName: string | null;
  eligibleAdmins: EligibleAdminTarget[];
}

export function fetchAccountDeletionStatus(): Promise<AccountDeletionStatus> {
  return apiRequest('/auth/account/deletion-status');
}

export function deleteAccount(payload: {
  confirmation: 'DELETE';
  password: string;
  transferAdminToUserId?: string;
}): Promise<{ deleted: boolean }> {
  return apiRequest('/auth/account', {
    method: 'DELETE',
    body: JSON.stringify(payload),
  });
}

// --- M8 Messaging & Notifications ---

export type ConversationType = 'candidate_recruiter' | 'recruiter_internal';

export interface ConversationParticipantSummary {
  id: string;
  fullName: string;
  role: AuthRole;
  designation: string | null;
  location?: string | null;
}

export interface ConversationApplicationContext {
  id: string;
  jobId: string;
  jobTitle: string;
  linkedAt?: string;
}

export interface ConversationLastMessage {
  id: string;
  senderId: string;
  body: string;
  createdAt: string;
}

export interface ConversationReadOnlyState {
  canSend: boolean;
  isReadOnly: boolean;
  readOnlyReason: 'recruiter_inactive' | 'ambiguous_company' | null;
  readOnlyNotice: string | null;
  isAmbiguous: boolean;
  recruiterActive: boolean;
}

export interface ConversationSummary {
  id: string;
  type: ConversationType;
  companyId: string;
  companyName: string | null;
  companySlug: string | null;
  applications: ConversationApplicationContext[];
  application: ConversationApplicationContext | null;
  otherParticipant: ConversationParticipantSummary | null;
  lastMessage: ConversationLastMessage | null;
  unreadCount: number;
  lastMessageAt: string | null;
  lastReadAt: string | null;
  canSend?: boolean;
  isReadOnly?: boolean;
  readOnlyReason?: 'recruiter_inactive' | 'ambiguous_company' | null;
  readOnlyNotice?: string | null;
  isAmbiguous?: boolean;
  recruiterActive?: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface CompanyColleague {
  userId: string;
  fullName: string;
  role: CompanyMemberRole;
  designation: string | null;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: 'new_message' | string;
  title: string;
  body: string;
  linkPath: string | null;
  referenceId: string | null;
  jobStatus?: JobStatus;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export function fetchSocketToken(): Promise<{ token: string; expiresInSeconds: number }> {
  return apiRequest('/auth/socket-token', {
    method: 'POST',
  });
}

export function fetchConversations(): Promise<{ conversations: ConversationSummary[] }> {
  return apiRequest('/conversations');
}

export function createOrGetConversation(payload: {
  type: ConversationType;
  recipientUserId: string;
  companyId?: string;
  applicationId?: string;
}): Promise<{
  conversation: {
    id: string;
    type: ConversationType;
    companyId: string;
    applicationIds: string[];
  };
  created: boolean;
}> {
  return apiRequest('/conversations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchCompanyColleagues(): Promise<{
  companyId: string;
  colleagues: CompanyColleague[];
}> {
  return apiRequest('/conversations/company-colleagues');
}

export function fetchConversationMessages(
  conversationId: string,
  page = 1,
  limit = 30,
): Promise<{
  messages: ChatMessage[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  conversationState?: ConversationReadOnlyState;
}> {
  return apiRequest(`/conversations/${conversationId}/messages?page=${page}&limit=${limit}`);
}

export function sendConversationMessage(
  conversationId: string,
  body: string,
): Promise<{ message: ChatMessage }> {
  return apiRequest(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

export function markConversationRead(
  conversationId: string,
): Promise<{ conversationId: string; lastReadAt: string; unreadCount: number }> {
  return apiRequest(`/conversations/${conversationId}/read`, {
    method: 'PATCH',
  });
}

export function fetchNotifications(params: {
  unreadOnly?: boolean;
  page?: number;
  limit?: number;
} = {}): Promise<{
  notifications: AppNotification[];
  unreadCount: number;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const qs = new URLSearchParams();
  if (params.unreadOnly) qs.set('unreadOnly', 'true');
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiRequest(`/notifications${query ? `?${query}` : ''}`);
}

export function markNotificationRead(
  notificationId: string,
): Promise<{ notification: AppNotification }> {
  return apiRequest(`/notifications/${notificationId}/read`, {
    method: 'PATCH',
  });
}

export function markAllNotificationsRead(): Promise<{
  markedCount: number;
  unreadCount: number;
}> {
  return apiRequest('/notifications/read-all', {
    method: 'PATCH',
  });
}

export function deleteNotification(notificationId: string): Promise<{
  deletedId: string;
  unreadCount: number;
}> {
  return apiRequest(`/notifications/${notificationId}`, {
    method: 'DELETE',
  });
}

export function deleteAllNotifications(): Promise<{
  deletedCount: number;
  unreadCount: number;
}> {
  return apiRequest('/notifications', {
    method: 'DELETE',
  });
}

// --- M10 Availability, Candidate Discovery, Matching & Invitations ---

export function fetchMyCandidateAvailability(): Promise<CandidateAvailabilitySettings> {
  return apiRequest('/profiles/candidate/me/availability');
}

export function updateMyCandidateAvailability(payload: {
  availability?: CandidateAvailability;
  isDiscoverable?: boolean;
  allowInvitations?: boolean;
}): Promise<CandidateAvailabilitySettings> {
  return apiRequest('/profiles/candidate/me/availability', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export interface DiscoverableCandidateItem {
  userId: string;
  fullName: string;
  location: string;
  summary: string;
  skills: string[];
  experience: ExperienceEntry[];
  education: EducationEntry[];
  portfolioUrl: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  availability: Exclude<CandidateAvailability, 'not_looking'>;
  allowInvitations: boolean;
  availabilityUpdatedAt: string;
  match: MatchExplanation | null;
}

export interface JobMatchCandidateItem extends DiscoverableCandidateItem {
  alreadyApplied: boolean;
  pendingInvitationId: string | null;
  match: MatchExplanation;
}

export function searchCandidates(params: {
  q?: string;
  skills?: string;
  location?: string;
  minExp?: number;
  maxExp?: number;
  availability?: 'actively_looking' | 'open_to_opportunities' | '';
  page?: number;
  limit?: number;
} = {}): Promise<{
  candidates: DiscoverableCandidateItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.skills?.trim()) qs.set('skills', params.skills.trim());
  if (params.location?.trim()) qs.set('location', params.location.trim());
  if (params.minExp !== undefined) qs.set('minExp', String(params.minExp));
  if (params.maxExp !== undefined) qs.set('maxExp', String(params.maxExp));
  if (params.availability) qs.set('availability', params.availability);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiRequest(`/candidates/search${query ? `?${query}` : ''}`);
}

export function fetchJobMatches(
  jobId: string,
  params: {
    availability?: 'actively_looking' | 'open_to_opportunities' | '';
    page?: number;
    limit?: number;
  } = {},
): Promise<{
  job: { id: string; title: string; status: JobStatus };
  matches: JobMatchCandidateItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const qs = new URLSearchParams();
  if (params.availability) qs.set('availability', params.availability);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiRequest(`/jobs/${jobId}/matches${query ? `?${query}` : ''}`);
}

export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface CandidateInvitationItem {
  id: string;
  status: InvitationStatus;
  message: string | null;
  respondedAt: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  job: {
    id: string;
    title: string;
    location: string;
    workMode: WorkMode;
    employmentType: EmploymentType;
    status: JobStatus;
  };
  company: {
    id: string;
    name: string;
    slug: string;
    industry: string;
  };
  invitedBy: { fullName: string } | null;
}

export interface RecruiterInvitationItem {
  id: string;
  status: InvitationStatus;
  message: string | null;
  respondedAt: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  job: {
    id: string;
    title: string;
    status: JobStatus;
  };
  candidate: {
    userId: string;
    fullName: string;
  };
}

export function sendJobInvitation(payload: {
  jobId: string;
  candidateUserId: string;
  message?: string | null;
}): Promise<{ invitation: { id: string; status: InvitationStatus; expiresAt: string } }> {
  return apiRequest('/invitations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchMyInvitations(): Promise<{ invitations: CandidateInvitationItem[] }> {
  return apiRequest('/invitations/me');
}

export function fetchCompanyInvitations(params: {
  jobId?: string;
  status?: InvitationStatus;
} = {}): Promise<{ invitations: RecruiterInvitationItem[] }> {
  const qs = new URLSearchParams();
  if (params.jobId) qs.set('jobId', params.jobId);
  if (params.status) qs.set('status', params.status);
  const query = qs.toString();
  return apiRequest(`/invitations/company${query ? `?${query}` : ''}`);
}

export function respondToInvitation(
  invitationId: string,
  action: 'accept' | 'decline',
): Promise<{ invitation: { id: string; status: InvitationStatus; respondedAt: string | null } }> {
  return apiRequest(`/invitations/${invitationId}/respond`, {
    method: 'PATCH',
    body: JSON.stringify({ action }),
  });
}

// --- M11 Phase 2: Candidate Resume Upload, Replacement, Removal, View & Download ---

export function fetchMyResume(): Promise<{ resume: ResumeMetadata | null }> {
  return apiRequest('/resumes/me');
}

export async function uploadMyResume(file: File): Promise<{
  resume: ResumeMetadata;
  previousDeleted: boolean;
  previousPreserved: boolean;
}> {
  const formData = new FormData();
  formData.append('file', file);

  const url = `${API_BASE_URL.replace(/\/$/, '')}/resumes/me`;
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    body: formData,
  });

  const payload = (await response.json().catch(() => null)) as
    | ApiSuccessResponse<{
        resume: ResumeMetadata;
        previousDeleted: boolean;
        previousPreserved: boolean;
      }>
    | ApiErrorResponse
    | null;

  if (!response.ok || !payload || !payload.success) {
    const message =
      payload && !payload.success ? payload.error.message : `Upload failed (${response.status})`;
    const code = payload && !payload.success ? payload.error.code : 'HTTP_ERROR';
    throw new ApiClientError(message, response.status, code);
  }

  return payload.data;
}

export function removeMyResume(): Promise<{
  removedVersionId: string;
  deleted: boolean;
  preservedForApplications: boolean;
}> {
  return apiRequest('/resumes/me', {
    method: 'DELETE',
  });
}

export function getMyResumeViewUrl(): string {
  return `${API_BASE_URL.replace(/\/$/, '')}/resumes/me/view`;
}

export function getMyResumeDownloadUrl(): string {
  return `${API_BASE_URL.replace(/\/$/, '')}/resumes/me/download`;
}

export function getApplicationResumeViewUrl(applicationId: string): string {
  return `${API_BASE_URL.replace(/\/$/, '')}/resumes/applications/${applicationId}/view`;
}

export function getApplicationResumeDownloadUrl(applicationId: string): string {
  return `${API_BASE_URL.replace(/\/$/, '')}/resumes/applications/${applicationId}/download`;
}

// --- M11 Phase 3B: Resume Extraction & Candidate-Controlled Profile Saving ---

export type ExtractionProcessingMode = 'gemini' | 'deterministic';
export type ExtractionFallbackReason =
  | 'missing_api_key'
  | 'quota_exceeded'
  | 'model_unavailable'
  | 'timeout'
  | 'provider_error'
  | 'invalid_response';

export interface ExtractionWarnings {
  trimmedFields: boolean;
  clearedDatesOrYears: boolean;
  skippedEntries: boolean;
  unknownFieldsRemoved: boolean;
  messages: string[];
}

export interface ResumePrivacyNotice {
  externalProcessing: boolean;
  geminiRequestSent: boolean;
  provider: ExtractionProcessingMode;
  freeTierMayUseForImprovement: boolean;
  piiRedactedBeforeTransmission: boolean;
  disclosure: string;
}

export interface ResumeExtractionSuggestions {
  summary: string;
  skills: string[];
  experience: ExperienceEntry[];
  education: EducationEntry[];
}

export interface ResumeExtractionResult {
  resumeVersionId: string;
  source: ExtractionProcessingMode;
  fallbackReason: ExtractionFallbackReason | null;
  modelUsed: string | null;
  geminiRequestSent: boolean;
  warnings: ExtractionWarnings;
  privacyNotice: ResumePrivacyNotice;
  suggestions: ResumeExtractionSuggestions;
}

export function extractMyResume(payload: {
  processingMode: ExtractionProcessingMode;
  geminiConsentAccepted?: boolean;
}): Promise<ResumeExtractionResult> {
  return apiRequest('/resumes/me/extract', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface ResumeSuggestionsSavePayload {
  expectedResumeVersionId: string;
  resumeSuggestions: {
    summary?: { operation: 'replace'; value: string };
    skills?: { operation: 'replace' | 'append'; value: string[] };
    experience?: { operation: 'replace' | 'append'; value: ExperienceEntry[] };
    education?: { operation: 'replace' | 'append'; value: EducationEntry[] };
  };
}

export function saveProfileResumeSuggestions(payload: ResumeSuggestionsSavePayload): Promise<{
  user: { id: string; email: string; fullName: string; role: AuthRole };
  profile: CandidateProfile;
  changedFields: string[];
  embeddingInvalidated: boolean;
}> {
  return apiRequest('/profiles/candidate/me', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}
