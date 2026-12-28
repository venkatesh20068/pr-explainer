import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { createPkcePair, type Encryptor, randomToken, safeEqual } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';
import { sessionCookieName, sessionCookieOptions } from '../middleware.js';
import type { SessionStore } from '../services/sessions.js';

const OAUTH_TX_COOKIE = 'oauth_tx';
const OAUTH_TX_TTL_MS = 10 * 60 * 1000;

const OAuthTx = z.object({ state: z.string(), verifier: z.string(), exp: z.number() });

const CallbackQuery = z.object({
  code: z.string().min(1).max(512).optional(),
  state: z.string().min(1).max(512).optional(),
  error: z.string().max(100).optional(),
});

/**
 * GitHub OAuth 2.0 authorization-code flow with `state` (CSRF) and PKCE (S256).
 * See docs/SPEC.md §6.1.
 */
export function authRouter(deps: AppDeps, sessions: SessionStore, encryptor: Encryptor): Router {
  const { config, github, prisma } = deps;
  const router = Router();

  const txCookieOptions = {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax' as const, // must survive the top-level redirect back from github.com
    path: '/auth',
  };

  /** Redirects the browser back to the app, optionally with a login error code for the UI. */
  const backToApp = (error?: string) => `${config.appBaseUrl}/${error ? `?login_error=${encodeURIComponent(error)}` : ''}`;

  router.get('/login', (_req, res) => {
    const state = randomToken(24);
    const { verifier, challenge } = createPkcePair();
    const tx = encryptor.encrypt(JSON.stringify({ state, verifier, exp: Date.now() + OAUTH_TX_TTL_MS }));
    res.cookie(OAUTH_TX_COOKIE, tx, { ...txCookieOptions, maxAge: OAUTH_TX_TTL_MS });
    res.redirect(302, github.authorizeUrl({ state, codeChallenge: challenge }));
  });

  router.get('/callback', async (req, res) => {
    const rawTx = req.cookies?.[OAUTH_TX_COOKIE];
    res.clearCookie(OAUTH_TX_COOKIE, txCookieOptions); // one-time use, whatever happens next

    const query = CallbackQuery.safeParse(req.query);
    if (!query.success) return res.redirect(302, backToApp('invalid_request'));
    if (query.data.error) return res.redirect(302, backToApp(query.data.error === 'access_denied' ? 'access_denied' : 'github_error'));

    const { code, state } = query.data;
    const decrypted = typeof rawTx === 'string' ? encryptor.decrypt(rawTx) : null;
    const tx = decrypted ? OAuthTx.safeParse(JSON.parse(decrypted)) : null;
    if (!code || !state || !tx?.success || tx.data.exp < Date.now() || !safeEqual(tx.data.state, state)) {
      return res.redirect(302, backToApp('invalid_state'));
    }

    try {
      const token = await github.exchangeCode(code, tx.data.verifier);
      const ghUser = await github.getUser(token);
      const user = await prisma.user.upsert({
        where: { githubId: ghUser.id },
        create: { githubId: ghUser.id, login: ghUser.login, avatarUrl: ghUser.avatarUrl },
        update: { login: ghUser.login, avatarUrl: ghUser.avatarUrl },
      });
      const sid = await sessions.create(user.id, token);
      res.cookie(sessionCookieName(config), sid, sessionCookieOptions(config));
      logger.info('login', { userId: user.id });
      return res.redirect(302, backToApp());
    } catch (err) {
      logger.warn('login failed', { error: err instanceof Error ? err.message : String(err) });
      return res.redirect(302, backToApp('login_failed'));
    }
  });

  router.post('/logout', async (req, res) => {
    await sessions.destroyByRaw(req.cookies?.[sessionCookieName(config)]);
    res.clearCookie(sessionCookieName(config), { ...sessionCookieOptions(config), maxAge: undefined });
    res.status(204).end();
  });

  return router;
}
