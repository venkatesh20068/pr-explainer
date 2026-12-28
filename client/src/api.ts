/**
 * Typed API client. Mirrors docs/openapi.yaml.
 * Requests go to the same origin (Vite proxy in dev, Express in prod), so the
 * httpOnly session cookie is sent automatically and never touched by JavaScript.
 */

export type RiskLevel = 'low' | 'medium' | 'high';

export interface Me {
  id: string;
  login: string;
  avatarUrl: string | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  hasNextPage: boolean;
}

export interface Repo {
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
  description: string | null;
  language: string | null;
  updatedAt: string;
}

export interface PullSummary {
  number: number;
  title: string;
  state: 'open' | 'closed';
  draft: boolean;
  merged: boolean;
  author: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PullDetail extends PullSummary {
  body: string | null;
  htmlUrl: string;
  headSha: string;
  baseRef: string;
  headRef: string;
  additions: number;
  deletions: number;
  changedFiles: number;
}

export interface ExplanationContent {
  summary: string;
  keyChanges: string[];
  risks: { level: RiskLevel; description: string }[];
  suggestedTests: string[];
  overallRisk: RiskLevel;
}

export interface Explanation {
  id: string;
  owner: string;
  repo: string;
  prNumber: number;
  prTitle: string;
  headSha: string;
  content: ExplanationContent;
  truncated: boolean;
  filesChanged: number;
  model: string;
  createdAt: string;
  updatedAt: string;
  cached: boolean;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Called on any 401 so the app can drop back to the login screen. */
let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Is it running?');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) onUnauthorized();
    const err = data?.error;
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? `Request failed (HTTP ${res.status})`);
  }
  return data as T;
}

const seg = encodeURIComponent;

export const api = {
  me: () => request<Me>('/api/me'),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  repos: (page = 1) => request<Page<Repo>>(`/api/repos?page=${page}`),
  pulls: (owner: string, repo: string, state: 'open' | 'closed', page = 1) =>
    request<Page<PullSummary>>(`/api/repos/${seg(owner)}/${seg(repo)}/pulls?state=${state}&page=${page}`),
  pull: (owner: string, repo: string, number: number) =>
    request<{ pull: PullDetail; explanation: Explanation | null }>(`/api/repos/${seg(owner)}/${seg(repo)}/pulls/${number}`),
  explain: (owner: string, repo: string, number: number, refresh = false) =>
    request<Explanation>(`/api/repos/${seg(owner)}/${seg(repo)}/pulls/${number}/explain`, {
      method: 'POST',
      body: JSON.stringify({ refresh }),
    }),
  history: (page = 1) => request<Page<Explanation>>(`/api/explanations?page=${page}`),
  explanation: (id: string) => request<Explanation>(`/api/explanations/${seg(id)}`),
};
