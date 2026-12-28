import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';

type Level = 'info' | 'warn' | 'error';

/**
 * Minimal structured (JSON) logger. Rule: never log tokens, cookies, query strings,
 * request bodies or PR diffs. Silent during tests.
 */
function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  if (process.env.NODE_ENV === 'test') return;
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}

export const logger = {
  info: (msg: string, fields?: Record<string, unknown>) => log('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => log('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => log('error', msg, fields),
};

/** Logs one line per request: id, method, path (without query string), status, duration. */
export const requestLogger: RequestHandler = (req, res, next) => {
  const start = performance.now();
  const requestId = randomUUID();
  res.setHeader('X-Request-Id', requestId);
  res.on('finish', () => {
    logger.info('request', {
      requestId,
      method: req.method,
      path: req.originalUrl.split('?')[0], // never log query strings (OAuth codes etc.)
      status: res.statusCode,
      durationMs: Math.round(performance.now() - start),
    });
  });
  next();
};
