import { AppError } from '../lib/errors.js';

/**
 * Thin GitHub REST v3 client. Shows the Day 8 integration concerns explicitly:
 * pagination (Link header), rate limits, retries with backoff, and error mapping.
 * Every call uses the *signed-in user's* token, so GitHub enforces their permissions.
 */

export interface Page<T> {
  items: T[];
  page: number;
  hasNextPage: boolean;
}

export interface GitHubUser {
  id: number;
  login: string;
  avatarUrl: string | null;
}

export interface RepoSummary {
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

export interface PullFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  /** Missing for binary files or very large diffs. */
  patch?: string;
}

/** The contract the rest of the app depends on (mocked in tests). */
export interface GitHubApi {
  authorizeUrl(params: { state: string; codeChallenge: string }): string;
  exchangeCode(code: string, codeVerifier: string): Promise<string>;
  getUser(token: string): Promise<GitHubUser>;
  listRepos(token: string, page: number): Promise<Page<RepoSummary>>;
  listPulls(token: string, owner: string, repo: string, state: 'open' | 'closed', page: number): Promise<Page<PullSummary>>;
  getPull(token: string, owner: string, repo: string, number: number): Promise<PullDetail>;
  listPullFiles(token: string, owner: string, repo: string, number: number): Promise<PullFile[]>;
}

interface GitHubClientOptions {
  clientId: string;
  clientSecret: string;
  scopes: string;
  callbackUrl: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  apiBase?: string;
}

const RETRY_DELAYS_MS = [300, 1000];
const MAX_FILE_PAGES = 3; // 3 x 100 files is plenty for a review

/** Raw GitHub JSON; mapped to the typed objects above. */
type Json = any;

export class GitHubClient implements GitHubApi {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly apiBase: string;

  constructor(private readonly opts: GitHubClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.apiBase = opts.apiBase ?? 'https://api.github.com';
  }

  authorizeUrl({ state, codeChallenge }: { state: string; codeChallenge: string }): string {
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', this.opts.clientId);
    url.searchParams.set('redirect_uri', this.opts.callbackUrl);
    url.searchParams.set('scope', this.opts.scopes);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('allow_signup', 'false');
    return url.toString();
  }

  async exchangeCode(code: string, codeVerifier: string): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchImpl('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: this.opts.clientId,
          client_secret: this.opts.clientSecret,
          code,
          redirect_uri: this.opts.callbackUrl,
          code_verifier: codeVerifier,
        }),
      });
    } catch {
      throw new AppError(502, 'GITHUB_ERROR', 'Could not reach GitHub');
    }
    const data: Json = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.access_token !== 'string') {
      // data.error is e.g. "bad_verification_code"; safe to surface, never includes secrets
      throw new AppError(401, 'UNAUTHENTICATED', `GitHub login failed${data.error ? `: ${data.error}` : ''}`);
    }
    return data.access_token;
  }

  async getUser(token: string): Promise<GitHubUser> {
    const { data } = await this.request(token, '/user');
    return { id: data.id, login: data.login, avatarUrl: data.avatar_url ?? null };
  }

  async listRepos(token: string, page: number): Promise<Page<RepoSummary>> {
    const { data, hasNextPage } = await this.request(
      token,
      `/user/repos?sort=updated&per_page=30&page=${page}&affiliation=owner,collaborator,organization_member`,
    );
    return {
      page,
      hasNextPage,
      items: (data as Json[]).map((r) => ({
        owner: r.owner.login,
        name: r.name,
        fullName: r.full_name,
        private: Boolean(r.private),
        description: r.description ?? null,
        language: r.language ?? null,
        updatedAt: r.updated_at,
      })),
    };
  }

  async listPulls(token: string, owner: string, repo: string, state: 'open' | 'closed', page: number): Promise<Page<PullSummary>> {
    const { data, hasNextPage } = await this.request(
      token,
      `/repos/${enc(owner)}/${enc(repo)}/pulls?state=${state}&sort=updated&direction=desc&per_page=20&page=${page}`,
    );
    return { page, hasNextPage, items: (data as Json[]).map(mapPullSummary) };
  }

  async getPull(token: string, owner: string, repo: string, number: number): Promise<PullDetail> {
    const { data } = await this.request(token, `/repos/${enc(owner)}/${enc(repo)}/pulls/${number}`);
    return {
      ...mapPullSummary(data),
      body: data.body ?? null,
      htmlUrl: data.html_url,
      headSha: data.head.sha,
      baseRef: data.base.ref,
      headRef: data.head.ref,
      additions: data.additions ?? 0,
      deletions: data.deletions ?? 0,
      changedFiles: data.changed_files ?? 0,
    };
  }

  async listPullFiles(token: string, owner: string, repo: string, number: number): Promise<PullFile[]> {
    const files: PullFile[] = [];
    for (let page = 1; page <= MAX_FILE_PAGES; page++) {
      const { data, hasNextPage } = await this.request(
        token,
        `/repos/${enc(owner)}/${enc(repo)}/pulls/${number}/files?per_page=100&page=${page}`,
      );
      for (const f of data as Json[]) {
        files.push({ filename: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch });
      }
      if (!hasNextPage) break;
    }
    return files;
  }

  /** GET with retries on network errors / 5xx, and mapping of GitHub errors to AppErrors. */
  private async request(token: string, path: string): Promise<{ data: Json; hasNextPage: boolean }> {
    for (let attempt = 0; ; attempt++) {
      let res: Response | undefined;
      try {
        res = await this.fetchImpl(`${this.apiBase}${path}`, {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'pr-explainer',
          },
        });
      } catch {
        res = undefined; // network error → retry
      }

      const retryable = !res || res.status >= 500;
      if (retryable && attempt < RETRY_DELAYS_MS.length) {
        await this.sleep(RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      if (!res) throw new AppError(502, 'GITHUB_ERROR', 'Could not reach GitHub');
      if (res.ok) {
        const link = res.headers.get('link') ?? '';
        return { data: await res.json(), hasNextPage: /rel="next"/.test(link) };
      }
      throw mapGitHubError(res);
    }
  }
}

function mapGitHubError(res: Response): AppError {
  const remaining = res.headers.get('x-ratelimit-remaining');
  if (res.status === 429 || (res.status === 403 && remaining === '0')) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const when = Number.isFinite(reset) && reset > 0 ? ` Try again after ${new Date(reset * 1000).toISOString()}.` : '';
    return new AppError(429, 'RATE_LIMITED', `GitHub rate limit exceeded.${when}`);
  }
  switch (res.status) {
    case 401:
      return new AppError(401, 'UNAUTHENTICATED', 'GitHub session expired. Please sign in again.');
    case 403:
      return new AppError(403, 'GITHUB_FORBIDDEN', 'GitHub denied access to this resource.');
    case 404:
      // GitHub returns 404 (not 403) for private repos you cannot see.
      return new AppError(404, 'NOT_FOUND', 'Not found on GitHub (or you do not have access).');
    default:
      return new AppError(502, 'GITHUB_ERROR', `GitHub returned HTTP ${res.status}`);
  }
}

function mapPullSummary(p: Json): PullSummary {
  return {
    number: p.number,
    title: p.title,
    state: p.state,
    draft: Boolean(p.draft),
    merged: Boolean(p.merged_at),
    author: p.user?.login ?? null,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  };
}

const enc = encodeURIComponent;
