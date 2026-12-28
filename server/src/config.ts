import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Loads the repo-root `.env` file (if present) into process.env.
 * Variables already set in the environment win (Docker / hosting platform).
 */
export function loadDotEnv(): void {
  const envPath = fileURLToPath(new URL('../../.env', import.meta.url));
  if (!existsSync(envPath)) return;
  const before = { ...process.env };
  process.loadEnvFile(envPath);
  // process.loadEnvFile overrides existing values; restore anything that was set before.
  for (const [key, value] of Object.entries(before)) process.env[key] = value;
}

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_BASE_URL: z.url(),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  GITHUB_SCOPES: z.string().default('read:user'),
  GEMINI_API_KEY: z.string().min(1),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  MAX_DIFF_CHARS: z.coerce.number().int().min(1000).max(500_000).default(60_000),
});

export interface AppConfig {
  port: number;
  env: 'development' | 'production' | 'test';
  isProduction: boolean;
  /** Origin the browser uses, e.g. http://localhost:5173 (no trailing slash). */
  appBaseUrl: string;
  appOrigin: string;
  sessionSecret: string;
  github: { clientId: string; clientSecret: string; scopes: string; callbackUrl: string };
  gemini: { apiKey: string; model: string };
  maxDiffChars: number;
}

/** Validates environment variables once at startup; fails fast with a readable message. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration. Check your .env file (see .env.example):\n${problems}`);
  }
  const c = parsed.data;
  const appBaseUrl = c.APP_BASE_URL.replace(/\/+$/, '');
  return {
    port: c.PORT,
    env: c.NODE_ENV,
    isProduction: c.NODE_ENV === 'production',
    appBaseUrl,
    appOrigin: new URL(appBaseUrl).origin,
    sessionSecret: c.SESSION_SECRET,
    github: {
      clientId: c.GITHUB_CLIENT_ID,
      clientSecret: c.GITHUB_CLIENT_SECRET,
      scopes: c.GITHUB_SCOPES,
      callbackUrl: `${appBaseUrl}/auth/callback`,
    },
    gemini: { apiKey: c.GEMINI_API_KEY, model: c.GEMINI_MODEL },
    maxDiffChars: c.MAX_DIFF_CHARS,
  };
}
