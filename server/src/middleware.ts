import type { CookieOptions, ErrorRequestHandler, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AppConfig } from './config.js';
import { AppError } from './lib/errors.js';
import type { ActiveSession, SessionStore } from './services/sessions.js';
import { SESSION_TTL_MS } from './services/sessions.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth for authenticated routes. */
      auth?: ActiveSession;
    }
  }
}

/* ------------------------------ cookies ------------------------------ */

/** In production the `__Host-` prefix forces Secure, Path=/ and no Domain (cannot be set by subdomains). */
export function sessionCookieName(config: AppConfig): string {
  return config.isProduction ? '__Host-sid' : 'sid';
}

export function sessionCookieOptions(config: AppConfig): CookieOptions {
  return {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
}

/* ------------------------------ auth ------------------------------ */

export function requireAuth(config: AppConfig, sessions: SessionStore): RequestHandler {
  const cookieName = sessionCookieName(config);
  return async (req, _res, next) => {
    const session = await sessions.get(req.cookies?.[cookieName]);
    if (!session) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
    req.auth = session;
    next();
  };
}

/**
 * If GitHub says the token is no longer valid (revoked), end our session too,
 * so the UI drops back to the login screen.
 */
export function endSessionOnGitHub401(config: AppConfig, sessions: SessionStore): ErrorRequestHandler {
  return async (err, req, res, next) => {
    if (err instanceof AppError && err.code === 'UNAUTHENTICATED' && req.auth) {
      await sessions.destroy(req.auth.sessionId);
      res.clearCookie(sessionCookieName(config), { ...sessionCookieOptions(config), maxAge: undefined });
    }
    next(err);
  };
}

/* ------------------------------ CSRF ------------------------------ */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth (on top of SameSite=Lax cookies): state-changing requests must come
 * from our own origin. Browsers always send Origin on cross-site POSTs.
 */
export function requireSameOrigin(config: AppConfig): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    let origin = req.get('origin');
    if (!origin) {
      const referer = req.get('referer');
      try {
        origin = referer ? new URL(referer).origin : undefined;
      } catch {
        origin = undefined;
      }
    }
    if (origin !== config.appOrigin) {
      throw new AppError(403, 'FORBIDDEN_ORIGIN', 'Request origin not allowed.');
    }
    next();
  };
}

/* ------------------------------ rate limits ------------------------------ */

const rateLimitHandler: RequestHandler = (_req, res) => {
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } });
};

/** Broad limit per IP for everything under /api and /auth. */
export const createGlobalLimiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });

/** Tight limit per user on the expensive AI endpoint (cost control). Must run after requireAuth. */
export const createExplainLimiter = () =>
  rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => req.auth?.userId ?? 'anonymous',
    handler: rateLimitHandler,
  });
