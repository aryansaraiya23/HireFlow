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
