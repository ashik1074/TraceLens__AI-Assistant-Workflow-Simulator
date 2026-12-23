import type { ExecutionRecord, LatestResponse, LogFilters } from '@/types';

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const TOKEN = import.meta.env.VITE_API_TOKEN ?? '';

export const UNAUTHORIZED_EVENT = 'tracelens:unauthorized';

export interface SessionUser {
  email: string;
  name: string;
  role: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      // The session lives in an httpOnly cookie; send it even to a separate API origin.
      credentials: 'include',
      ...init,
      headers: {
        Accept: 'application/json',
        ...(TOKEN ? { 'x-api-key': TOKEN } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiError(
      'Cannot reach the simulator API. Is the backend running on port 4000?',
      0,
      'NETWORK',
    );
  }

  const text = await response.text();
  const payload = text ? safeParse(text) : null;

  if (!response.ok) {
    const message =
      (payload && typeof payload === 'object' && 'message' in payload
        ? String((payload as { message: unknown }).message)
        : null) ?? `Request failed with status ${response.status}.`;
    const code =
      payload && typeof payload === 'object' && 'code' in payload
        ? String((payload as { code: unknown }).code)
        : undefined;
    // A data call that lost its session sends the app back to the sign-in page.
    if (response.status === 401 && code === 'AUTH_REQUIRED') {
      window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
    }
    throw new ApiError(message, response.status, code);
  }

  return payload as T;
};

const safeParse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
};

/** `limit` 0 means "every record" — the parameter is then left off entirely. */
const toQuery = (filters: Partial<LogFilters>, limit: number): string => {
  const params = new URLSearchParams();
  if (limit > 0) params.set('limit', String(limit));
  if (filters.q) params.set('q', filters.q);
  if (filters.component && filters.component !== 'ALL') params.set('component', filters.component);
  if (filters.statuses?.length) params.set('status', filters.statuses.join(','));
  if (filters.kinds?.length) params.set('kind', filters.kinds.join(','));
  if (filters.tool) params.set('tool', filters.tool);
  if (filters.from) params.set('from', new Date(filters.from).toISOString());
  if (filters.to) params.set('to', new Date(filters.to).toISOString());
  return params.toString();
};

export const api = {
  latest: (filters: Partial<LogFilters>, limit = 0) =>
    request<LatestResponse>(`/api/logs/latest?${toQuery(filters, limit)}`),

  /** Reads what was appended to the log files and returns the filtered list. */
  refresh: (filters: Partial<LogFilters>, limit = 0) =>
    request<LatestResponse>(`/api/logs/refresh?${toQuery(filters, limit)}`, { method: 'POST' }),

  execution: (id: string) => request<ExecutionRecord>(`/api/logs/${encodeURIComponent(id)}`),

  auth: {
    me: () => request<{ user: SessionUser }>('/api/auth/me'),
    login: (email: string, password: string, remember: boolean) =>
      request<{ user: SessionUser }>('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, remember }),
      }),
    logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  },

  health: () => request<{ status: string; logSource: string }>('/api/health'),
};
