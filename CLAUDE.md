# CLAUDE.md — rules for AI assistants working in this repo

PR Explainer: sign in with GitHub, pick a PR, get a Gemini explanation (summary, risks, suggested tests).
Full spec: `docs/SPEC.md`. API contract: `docs/openapi.yaml`. Security review: `docs/SECURITY_REVIEW.md`.

## Repo map

```
server/   Express 5 + TypeScript (ESM) + Prisma/SQLite
  src/app.ts            createApp(deps): middleware order, routers, static client
  src/config.ts         env validation (Zod), fail fast
  src/middleware.ts     requireAuth, Origin check (CSRF), rate limits, cookie options
  src/routes/auth.ts    GitHub OAuth (state + PKCE), logout
  src/routes/api.ts     repos, pulls, explain, history
  src/services/         github.ts (REST client), explainer.ts (Gemini + prompt + output schema),
                        diff.ts (diff budget), sessions.ts (server-side sessions)
  src/lib/              crypto (AES-GCM, PKCE), errors (AppError + handler), logger
  prisma/               schema.prisma + migrations
  test/                 Vitest + Supertest; GitHub & Gemini are fakes (test/helpers.ts)
client/   React 19 + Vite + TypeScript
  src/api.ts            typed fetch client (mirror of openapi.yaml)
  src/pages/, src/components/
docs/     SPEC, openapi.yaml, SECURITY_REVIEW, HANDOFF
```

## Commands (Node 26, see `.nvmrc`)

| Task                       | Command                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| Install                    | `npm install`                                                                              |
| Dev (API :3000 + UI :5173) | `npm run dev`                                                                              |
| All checks (CI equivalent) | `npm run check` then `npm run format:check`                                                |
| Server tests only          | `npm test -w server`                                                                       |
| New DB migration           | edit `server/prisma/schema.prisma`, then `npm run db:migrate -w server -- --name <change>` |

## Coding rules

1. TypeScript strict everywhere. No `any` outside the raw GitHub JSON mapping in `services/github.ts`.
2. Server imports use `.js` extensions (NodeNext ESM).
3. Every route validates `params`, `query` and `body` with Zod **before** using them.
4. Errors: throw `AppError(status, code, message)`. Never send stack traces or upstream error bodies to the client.
5. External services are reached only through the `GitHubApi` and `PrExplainer` interfaces, so tests can swap in fakes.
6. Keep `docs/openapi.yaml` and `client/src/api.ts` in sync with any API change, in the same commit.
7. Tests are written alongside features: every new endpoint gets a Supertest test (happy path, auth, validation).

## Security rules (must hold for every change; checked in `docs/SECURITY_REVIEW.md`)

- **Secrets:** only from env (`src/config.ts`). Never hard-code, log or send keys/tokens to the client. `.env` is never committed.
- **SQL injection:** Prisma query API only. No `$queryRawUnsafe` / `$executeRawUnsafe`; `$queryRaw` only with tagged templates.
- **AuthZ / IDOR:** every Prisma query on user data includes `userId: req.auth.userId`. Not found and not yours both return 404.
- **GitHub access:** always call GitHub with the _user's_ token, and fetch the PR before explaining it (proves access).
- **XSS:** React text rendering only. `dangerouslySetInnerHTML` is forbidden. AI output and PR text are untrusted.
- **CSRF:** non-GET routes stay behind `requireSameOrigin`; cookies stay `HttpOnly` + `SameSite=Lax` (+ `Secure` in prod).
- **Prompt injection:** PR title/body/diff go only inside the `<pr_*>` delimiters via `sanitizeUntrusted`. The model gets no tools. Its output is validated with `ExplanationContentSchema` before use or storage and is never executed or used to build queries/URLs.
- **Cost/abuse:** keep the explain rate limit and the `MAX_DIFF_CHARS` budget.
- **Logging:** no tokens, cookies, query strings, request bodies or diffs in logs.
- **Dependencies:** no new dependency without a reason; `npm audit --omit=dev --audit-level=high` must pass.

## Hallucination guard

- Before using a library API, check the installed version's types in `node_modules` (e.g. `@google/genai` is v3, `zod` is v4, `express` is v5).
- GitHub REST endpoints must exist in the official docs (https://docs.github.com/rest). Don't invent fields: map only what the response really contains.

## Optional: GitHub MCP

`.mcp.json` configures the official GitHub MCP server for Claude Code. Set a read-only fine-grained PAT in the `GITHUB_PAT`
environment variable to let the assistant read issues and PRs while developing. The app itself does **not** use MCP at runtime; it calls the
REST API directly.
