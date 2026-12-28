import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { fakeExplainer, fakeGitHub, loginAs, makeApp, ORIGIN, prisma, resetDb, samplePull } from './helpers.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

/** Pulls `name=value` out of a Set-Cookie header list. */
function cookieFrom(res: request.Response, name: string): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const line = raw?.find((c) => c.startsWith(`${name}=`));
  return line?.split(';')[0];
}

describe('public endpoints', () => {
  it('GET /api/health is public', async () => {
    const res = await request(makeApp().app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('sets security headers', async () => {
    const res = await request(makeApp().app).get('/api/health');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('serves the OpenAPI contract', async () => {
    const res = await request(makeApp().app).get('/api/openapi.yaml');
    expect(res.status).toBe(200);
    expect(res.text).toContain('openapi: 3.1');
  });
});

describe('auth (AC-1, AC-2)', () => {
  it('rejects API calls without a session', async () => {
    const res = await request(makeApp().app).get('/api/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a forged session cookie', async () => {
    const res = await request(makeApp().app).get('/api/me').set('Cookie', 'sid=forged');
    expect(res.status).toBe(401);
  });

  it('runs the full OAuth flow: login → callback → session', async () => {
    const { app, github } = makeApp();
    const agent = request.agent(app);

    const login = await agent.get('/auth/login');
    expect(login.status).toBe(302);
    const state = new URL(login.headers.location!).searchParams.get('state')!;
    expect(cookieFrom(login, 'oauth_tx')).toBeDefined();

    const cb = await agent.get(`/auth/callback?code=abc&state=${state}`);
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe(`${ORIGIN}/`);
    expect(github.exchangeCode).toHaveBeenCalledWith('abc', expect.any(String)); // PKCE verifier sent
    const setCookie = (cb.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('sid='))!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.login).toBe('octocat');

    // The raw cookie value is never stored, and the token is stored encrypted.
    const session = await prisma.session.findFirstOrThrow();
    expect(session.accessTokenEnc).not.toContain('gh-token');
  });

  it('rejects a callback with a mismatched state and creates no session', async () => {
    const { app, github } = makeApp();
    const agent = request.agent(app);
    await agent.get('/auth/login');
    const cb = await agent.get('/auth/callback?code=abc&state=attacker');
    expect(cb.headers.location).toBe(`${ORIGIN}/?login_error=invalid_state`);
    expect(github.exchangeCode).not.toHaveBeenCalled();
    expect(await prisma.session.count()).toBe(0);
  });

  it('rejects a callback without the oauth_tx cookie', async () => {
    const cb = await request(makeApp().app).get('/auth/callback?code=abc&state=x');
    expect(cb.headers.location).toContain('login_error=invalid_state');
  });

  it('handles the user cancelling on GitHub', async () => {
    const cb = await request(makeApp().app).get('/auth/callback?error=access_denied');
    expect(cb.headers.location).toBe(`${ORIGIN}/?login_error=access_denied`);
  });

  it('logs out and deletes the session', async () => {
    const { cookie } = await loginAs();
    const app = makeApp().app;
    const res = await request(app).post('/auth/logout').set('Cookie', cookie).set('Origin', ORIGIN);
    expect(res.status).toBe(204);
    expect(await prisma.session.count()).toBe(0);
    expect((await request(app).get('/api/me').set('Cookie', cookie)).status).toBe(401);
  });

  it('expires sessions', async () => {
    const { cookie } = await loginAs();
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(makeApp().app).get('/api/me').set('Cookie', cookie)).status).toBe(401);
  });
});

describe('CSRF origin check (AC-8)', () => {
  it('rejects POST from a foreign origin', async () => {
    const { cookie } = await loginAs();
    const res = await request(makeApp().app)
      .post('/api/repos/acme/api/pulls/7/explain')
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example')
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('rejects POST with no Origin or Referer', async () => {
    const { cookie } = await loginAs();
    const res = await request(makeApp().app).post('/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(403);
  });
});

describe('GitHub proxy endpoints', () => {
  it('lists repos and pulls', async () => {
    const { cookie } = await loginAs();
    const { app, github } = makeApp();
    const repos = await request(app).get('/api/repos?page=2').set('Cookie', cookie);
    expect(repos.status).toBe(200);
    expect(repos.body.items[0].fullName).toBe('acme/api');
    expect(github.listRepos).toHaveBeenCalledWith('token-octocat', 2);

    const pulls = await request(app).get('/api/repos/acme/api/pulls?state=closed').set('Cookie', cookie);
    expect(pulls.status).toBe(200);
    expect(github.listPulls).toHaveBeenCalledWith('token-octocat', 'acme', 'api', 'closed', 1);
  });

  it.each([
    ['/api/repos/acme/api/pulls?state=all', 'bad state'],
    ['/api/repos/acme/api/pulls?page=0', 'bad page'],
    ['/api/repos/ac%20me/api/pulls', 'bad owner'],
    ['/api/repos/acme/../pulls', 'dot segments'],
    ['/api/repos/acme/api/pulls/-1', 'bad number'],
  ])('validates input: %s (%s)', async (url) => {
    const { cookie } = await loginAs();
    const res = await request(makeApp().app).get(url).set('Cookie', cookie);
    expect([400, 404]).toContain(res.status);
  });

  it('ends the session when GitHub says the token was revoked', async () => {
    const { cookie } = await loginAs();
    const github = fakeGitHub();
    github.listRepos.mockRejectedValueOnce(new AppError(401, 'UNAUTHENTICATED', 'expired'));
    const res = await request(makeApp({ github }).app).get('/api/repos').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(await prisma.session.count()).toBe(0);
  });
});

describe('explain (AC-3, AC-5, AC-6)', () => {
  const explain = (app: Parameters<typeof request>[0], cookie: string, body: object = {}) =>
    request(app).post('/api/repos/acme/api/pulls/7/explain').set('Cookie', cookie).set('Origin', ORIGIN).send(body);

  it('explains once, then serves from cache for the same head commit', async () => {
    const { cookie } = await loginAs();
    const { app, explainer } = makeApp();

    const first = await explain(app, cookie);
    expect(first.status).toBe(200);
    expect(first.body.cached).toBe(false);
    expect(first.body.content.overallRisk).toBe('medium');
    expect(first.body.model).toBe('fake-model');

    const second = await explain(app, cookie);
    expect(second.body.cached).toBe(true);
    expect(second.body.id).toBe(first.body.id);
    expect(explainer.explain).toHaveBeenCalledTimes(1);

    const detail = await request(app).get('/api/repos/acme/api/pulls/7').set('Cookie', cookie);
    expect(detail.body.pull.number).toBe(7);
    expect(detail.body.explanation.id).toBe(first.body.id);
  });

  it('regenerates when refresh=true or when the PR gets a new commit', async () => {
    const { cookie } = await loginAs();
    const github = fakeGitHub();
    const { app, explainer } = makeApp({ github });

    await explain(app, cookie);
    await explain(app, cookie, { refresh: true });
    expect(explainer.explain).toHaveBeenCalledTimes(2);
    expect(await prisma.explanation.count()).toBe(1); // refresh updates in place

    github.getPull.mockResolvedValue({ ...samplePull, headSha: 'sha-2' });
    const res = await explain(app, cookie);
    expect(res.body.cached).toBe(false);
    expect(await prisma.explanation.count()).toBe(2);
  });

  it('marks large diffs as truncated', async () => {
    const { cookie } = await loginAs();
    const github = fakeGitHub();
    github.listPullFiles.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => ({
        filename: `f${i}.ts`,
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: 'z'.repeat(7000),
      })),
    );
    const res = await explain(makeApp({ github }).app, cookie);
    expect(res.body.truncated).toBe(true);
    expect(res.body.filesChanged).toBe(20);
  });

  it('does not store bad AI output', async () => {
    const { cookie } = await loginAs();
    const explainer = fakeExplainer();
    explainer.explain.mockRejectedValue(new AppError(502, 'AI_BAD_OUTPUT', 'bad'));
    const res = await explain(makeApp({ explainer }).app, cookie);
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('AI_BAD_OUTPUT');
    expect(await prisma.explanation.count()).toBe(0);
  });

  it('does not call the AI when the user cannot see the PR', async () => {
    const { cookie } = await loginAs();
    const github = fakeGitHub();
    github.getPull.mockRejectedValue(new AppError(404, 'NOT_FOUND', 'nope'));
    const { app, explainer } = makeApp({ github });
    const res = await explain(app, cookie);
    expect(res.status).toBe(404);
    expect(explainer.explain).not.toHaveBeenCalled();
  });

  it('rejects unknown body fields', async () => {
    const { cookie } = await loginAs();
    const res = await explain(makeApp().app, cookie, { refresh: true, admin: true });
    expect(res.status).toBe(400);
  });
});

describe('history & access control (AC-4)', () => {
  it("lists only the user's own explanations and blocks IDOR", async () => {
    const alice = await loginAs(1, 'alice');
    const bob = await loginAs(2, 'bob');
    const app = makeApp().app;

    const created = await request(app)
      .post('/api/repos/acme/api/pulls/7/explain')
      .set('Cookie', alice.cookie)
      .set('Origin', ORIGIN)
      .send({});
    const id = created.body.id as string;

    const aliceList = await request(app).get('/api/explanations').set('Cookie', alice.cookie);
    expect(aliceList.body.items).toHaveLength(1);
    expect(aliceList.body.hasNextPage).toBe(false);

    const bobList = await request(app).get('/api/explanations').set('Cookie', bob.cookie);
    expect(bobList.body.items).toHaveLength(0);

    expect((await request(app).get(`/api/explanations/${id}`).set('Cookie', alice.cookie)).status).toBe(200);
    expect((await request(app).get(`/api/explanations/${id}`).set('Cookie', bob.cookie)).status).toBe(404);
  });
});
