import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { loadConfig, loadDotEnv } from './config.js';
import { logger } from './lib/logger.js';
import { GeminiExplainer } from './services/explainer.js';
import { GitHubClient } from './services/github.js';

loadDotEnv();
const config = loadConfig();
const prisma = new PrismaClient();

const app = createApp({
  config,
  prisma,
  github: new GitHubClient({
    clientId: config.github.clientId,
    clientSecret: config.github.clientSecret,
    scopes: config.github.scopes,
    callbackUrl: config.github.callbackUrl,
  }),
  explainer: new GeminiExplainer(config.gemini.apiKey, config.gemini.model),
});

const server = app.listen(config.port, () => {
  logger.info('server started', { port: config.port, env: config.env, appBaseUrl: config.appBaseUrl, model: config.gemini.model });
});

// Graceful shutdown (Docker sends SIGTERM).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info('shutting down', { signal });
    server.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
  });
}
