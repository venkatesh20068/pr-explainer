import type { Explanation } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { createExplainLimiter } from '../middleware.js';
import { buildDiff } from '../services/diff.js';
import { ExplanationContentSchema } from '../services/explainer.js';

/* ------------------------------ input validation ------------------------------ */

/** GitHub owner/repo names. '.' and '..' are rejected so they cannot alter the upstream URL path. */
const Name = z
  .string()
  .regex(/^[A-Za-z0-9._-]{1,100}$/, 'invalid name')
  .refine((v) => v !== '.' && v !== '..', 'invalid name');

const RepoParams = z.object({ owner: Name, repo: Name });
const PullParams = RepoParams.extend({ number: z.coerce.number().int().positive().max(1_000_000_000) });
const PageQuery = z.object({ page: z.coerce.number().int().min(1).max(100).default(1) });
const PullsQuery = PageQuery.extend({ state: z.enum(['open', 'closed']).default('open') });
const ExplainBody = z.object({ refresh: z.boolean().optional() }).strict();
const IdParams = z.object({ id: z.string().min(1).max(64) });

/* ------------------------------ response mapping ------------------------------ */

export function toExplanationDto(e: Explanation, cached: boolean) {
  const content = ExplanationContentSchema.safeParse(JSON.parse(e.content));
  if (!content.success) throw new AppError(500, 'INTERNAL', 'Stored explanation is corrupted.');
  return {
    id: e.id,
    owner: e.owner,
    repo: e.repo,
    prNumber: e.prNumber,
    prTitle: e.prTitle,
    headSha: e.headSha,
    content: content.data,
    truncated: e.truncated,
    filesChanged: e.filesChanged,
    model: e.model,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
    cached,
  };
}

const HISTORY_PAGE_SIZE = 20;

/* ------------------------------ routes (all require auth) ------------------------------ */

export function apiRouter(deps: AppDeps): Router {
  const { prisma, github, explainer, config } = deps;
  const router = Router();
  const explainLimiter = createExplainLimiter();

  router.get('/me', (req, res) => {
    const { userId, login, avatarUrl } = req.auth!;
    res.json({ id: userId, login, avatarUrl });
  });

  router.get('/repos', async (req, res) => {
    const { page } = PageQuery.parse(req.query);
    res.json(await github.listRepos(req.auth!.githubToken, page));
  });

  router.get('/repos/:owner/:repo/pulls', async (req, res) => {
    const { owner, repo } = RepoParams.parse(req.params);
    const { page, state } = PullsQuery.parse(req.query);
    res.json(await github.listPulls(req.auth!.githubToken, owner, repo, state, page));
  });

  router.get('/repos/:owner/:repo/pulls/:number', async (req, res) => {
    const { owner, repo, number } = PullParams.parse(req.params);
    const pull = await github.getPull(req.auth!.githubToken, owner, repo, number);
    const existing = await prisma.explanation.findUnique({
      where: { userId_owner_repo_prNumber_headSha: { userId: req.auth!.userId, owner, repo, prNumber: number, headSha: pull.headSha } },
    });
    res.json({ pull, explanation: existing ? toExplanationDto(existing, true) : null });
  });

  router.post('/repos/:owner/:repo/pulls/:number/explain', explainLimiter, async (req, res) => {
    const { owner, repo, number } = PullParams.parse(req.params);
    const { refresh } = ExplainBody.parse(req.body ?? {});
    const { userId, githubToken } = req.auth!;

    // AuthZ: fetching with the user's own token proves they can read this PR right now.
    const pull = await github.getPull(githubToken, owner, repo, number);
    const key = { userId, owner, repo, prNumber: number, headSha: pull.headSha };

    if (!refresh) {
      const cached = await prisma.explanation.findUnique({ where: { userId_owner_repo_prNumber_headSha: key } });
      if (cached) return res.json(toExplanationDto(cached, true));
    }

    const files = await github.listPullFiles(githubToken, owner, repo, number);
    const diff = buildDiff(files, config.maxDiffChars);
    const started = performance.now();
    const content = await explainer.explain({
      owner,
      repo,
      number,
      title: pull.title,
      body: pull.body,
      baseRef: pull.baseRef,
      headRef: pull.headRef,
      diff: diff.text,
      truncated: diff.truncated,
    });
    logger.info('explained', { userId, durationMs: Math.round(performance.now() - started), diffChars: diff.text.length });

    const data = {
      prTitle: pull.title.slice(0, 500),
      content: JSON.stringify(content),
      truncated: diff.truncated,
      filesChanged: files.length,
      model: explainer.model,
    };
    const saved = await prisma.explanation.upsert({
      where: { userId_owner_repo_prNumber_headSha: key },
      create: { ...key, ...data },
      update: data,
    });
    return res.json(toExplanationDto(saved, false));
  });

  router.get('/explanations', async (req, res) => {
    const { page } = PageQuery.parse(req.query);
    const rows = await prisma.explanation.findMany({
      where: { userId: req.auth!.userId }, // never another user's data
      orderBy: { updatedAt: 'desc' },
      skip: (page - 1) * HISTORY_PAGE_SIZE,
      take: HISTORY_PAGE_SIZE + 1, // one extra row tells us if there is a next page
    });
    res.json({
      page,
      hasNextPage: rows.length > HISTORY_PAGE_SIZE,
      items: rows.slice(0, HISTORY_PAGE_SIZE).map((r) => toExplanationDto(r, true)),
    });
  });

  router.get('/explanations/:id', async (req, res) => {
    const { id } = IdParams.parse(req.params);
    // Scoped by userId: someone else's id gives 404, not 403, so ids cannot be probed (IDOR).
    const row = await prisma.explanation.findFirst({ where: { id, userId: req.auth!.userId } });
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Explanation not found.');
    res.json(toExplanationDto(row, true));
  });

  return router;
}
