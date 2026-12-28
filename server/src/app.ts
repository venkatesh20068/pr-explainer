import type { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import swaggerUi from 'swagger-ui-express';
import { parse as parseYaml } from 'yaml';
import type { AppConfig } from './config.js';
import { Encryptor } from './lib/crypto.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { requestLogger } from './lib/logger.js';
import { createGlobalLimiter, endSessionOnGitHub401, requireAuth, requireSameOrigin } from './middleware.js';
import { apiRouter } from './routes/api.js';
import { authRouter } from './routes/auth.js';
import type { PrExplainer } from './services/explainer.js';
import type { GitHubApi } from './services/github.js';
import { SessionStore } from './services/sessions.js';

/** Everything the app needs from the outside world. Tests pass fakes for github/explainer. */
export interface AppDeps {
  config: AppConfig;
  prisma: PrismaClient;
  github: GitHubApi;
  explainer: PrExplainer;
}

// server/src/app.ts and server/dist/app.js are both two levels below the repo root.
const OPENAPI_PATH = fileURLToPath(new URL('../../docs/openapi.yaml', import.meta.url));
const CLIENT_DIST = fileURLToPath(new URL('../../client/dist', import.meta.url));

export function createApp(deps: AppDeps): Express {
  const { config } = deps;
  const app = express();
  const encryptor = new Encryptor(config.sessionSecret);
  const sessions = new SessionStore(deps.prisma, encryptor);

  app.disable('x-powered-by');
  if (config.isProduction) app.set('trust proxy', 1); // behind one reverse proxy (Render, nginx…)

  app.use(requestLogger);

  // API docs (dev only, mounted before helmet because Swagger UI needs inline styles).
  const openapiText = existsSync(OPENAPI_PATH) ? readFileSync(OPENAPI_PATH, 'utf8') : null;
  if (openapiText && !config.isProduction) {
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(parseYaml(openapiText)));
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:', 'https://avatars.githubusercontent.com'],
          // Only upgrade to https when we are actually served over https.
          'upgrade-insecure-requests': config.appBaseUrl.startsWith('https://') ? [] : null,
        },
      },
    }),
  );
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  // Public endpoints
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  if (openapiText) {
    app.get('/api/openapi.yaml', (_req, res) => {
      res.type('text/yaml').send(openapiText);
    });
  }

  const globalLimiter = createGlobalLimiter();
  const sameOrigin = requireSameOrigin(config);

  app.use('/auth', globalLimiter, sameOrigin, authRouter(deps, sessions, encryptor));
  app.use('/api', globalLimiter, sameOrigin, requireAuth(config, sessions), apiRouter(deps));

  // Production: serve the built React app from the same origin (SPA fallback to index.html).
  if (config.isProduction && existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
      res.sendFile(join(CLIENT_DIST, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(endSessionOnGitHub401(config, sessions));
  app.use(errorHandler);
  return app;
}
