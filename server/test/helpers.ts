import { PrismaClient } from '@prisma/client';
import { vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { Encryptor } from '../src/lib/crypto.js';
import type { ExplanationContent, PrExplainer } from '../src/services/explainer.js';
import type { GitHubApi, PullDetail } from '../src/services/github.js';
import { SessionStore } from '../src/services/sessions.js';

export const prisma = new PrismaClient();

export const testConfig: AppConfig = {
  port: 0,
  env: 'test',
  isProduction: false,
  appBaseUrl: 'http://localhost:5173',
  appOrigin: 'http://localhost:5173',
  sessionSecret: 'test-secret-test-secret-test-secret-1234',
  github: { clientId: 'cid', clientSecret: 'csecret', scopes: 'read:user', callbackUrl: 'http://localhost:5173/auth/callback' },
  gemini: { apiKey: 'fake', model: 'fake-model' },
  maxDiffChars: 60_000,
};

export const ORIGIN = testConfig.appOrigin;

export const samplePull: PullDetail = {
  number: 7,
  title: 'Add login rate limiting',
  state: 'open',
  draft: false,
  merged: false,
  author: 'octocat',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-02T00:00:00Z',
  body: 'Adds a limiter',
  htmlUrl: 'https://github.com/acme/api/pull/7',
  headSha: 'sha-1',
  baseRef: 'main',
  headRef: 'feature/limit',
  additions: 10,
  deletions: 2,
  changedFiles: 1,
};

export const sampleContent: ExplanationContent = {
  summary: 'Adds rate limiting to the login endpoint.',
  keyChanges: ['New limiter middleware in auth.ts'],
  risks: [{ level: 'medium', description: 'Shared IPs may be throttled.' }],
  suggestedTests: ['Send 11 logins in a minute and expect 429'],
  overallRisk: 'medium',
};

/** Fake GitHub: every method is a vi.fn() so tests can override and inspect calls. */
export function fakeGitHub() {
  return {
    authorizeUrl: vi.fn(
      (p: { state: string; codeChallenge: string }) => `https://github.example/authorize?state=${p.state}&cc=${p.codeChallenge}`,
    ),
    exchangeCode: vi.fn(async () => 'gh-token'),
    getUser: vi.fn(async () => ({ id: 42, login: 'octocat', avatarUrl: null })),
    listRepos: vi.fn(async (_t: string, page: number) => ({
      page,
      hasNextPage: false,
      items: [
        {
          owner: 'acme',
          name: 'api',
          fullName: 'acme/api',
          private: false,
          description: null,
          language: 'TypeScript',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
    })),
    listPulls: vi.fn(async (_t: string, _o: string, _r: string, _s: string, page: number) => ({
      page,
      hasNextPage: false,
      items: [samplePull],
    })),
    getPull: vi.fn(async () => samplePull),
    listPullFiles: vi.fn(async () => [
      { filename: 'src/auth.ts', status: 'modified', additions: 10, deletions: 2, patch: '@@ -1 +1 @@\n-a\n+b' },
    ]),
  } satisfies GitHubApi;
}

export function fakeExplainer(content: ExplanationContent = sampleContent) {
  return { model: 'fake-model', explain: vi.fn(async () => content) } satisfies PrExplainer;
}

export function makeApp(overrides: { github?: GitHubApi; explainer?: PrExplainer } = {}) {
  const github = overrides.github ?? fakeGitHub();
  const explainer = overrides.explainer ?? fakeExplainer();
  const app = createApp({ config: testConfig, prisma, github, explainer });
  return { app, github, explainer };
}

/** Creates a user with a live session and returns the Cookie header to use in requests. */
export async function loginAs(githubId = 42, login = 'octocat'): Promise<{ cookie: string; userId: string }> {
  const user = await prisma.user.create({ data: { githubId, login } });
  const sessions = new SessionStore(prisma, new Encryptor(testConfig.sessionSecret));
  const sid = await sessions.create(user.id, `token-${login}`);
  return { cookie: `sid=${sid}`, userId: user.id };
}

export async function resetDb(): Promise<void> {
  await prisma.explanation.deleteMany();
  await prisma.session.deleteMany();
  await prisma.user.deleteMany();
}
