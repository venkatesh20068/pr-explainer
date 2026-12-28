# Handoff document: PR Explainer v1.0

For whoever runs, demos or extends this project next. Setup steps are in the [README](../README.md); the design is in [SPEC.md](SPEC.md).

## 1. What it is

A small full-stack web app. A developer signs in with GitHub, chooses a pull request, and Google Gemini explains it: summary, key changes,
risks and suggested tests. Results are cached per user, per PR, per head commit.

## 2. Status

| Area                                      | State                                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Features in SPEC §1 goals 1–7             | ✅ Done                                                                                                                   |
| Tests                                     | ✅ 59 passing (51 server, 8 client); GitHub & Gemini mocked                                                               |
| Typecheck / build / format                | ✅ Clean                                                                                                                  |
| `npm audit`                               | ✅ 0 vulnerabilities                                                                                                      |
| Production build smoke test               | ✅ health, 401 on `/api/me`, OAuth redirect with state + PKCE, SPA fallback, 403 on foreign-origin POST, CSP/HSTS headers |
| Docker image                              | ⚠️ Dockerfile written and checked in CI, but **not built locally**: Docker isn't installed on the dev machine             |
| Live end-to-end with real GitHub + Gemini | ⚠️ Needs your OAuth App and Gemini key (step 2 of README)                                                                 |
| Deployment                                | ⚠️ `render.yaml` ready; not deployed yet (needs a GitHub repo + Render account)                                           |

## 3. Architecture in one minute

- One Node process serves the API **and** (in production) the built React app → same origin, no CORS, first-party cookies.
- Session = opaque random cookie → `Session` row (hashed id) → encrypted GitHub token. The browser never sees the token.
- `createApp(deps)` takes `config`, `prisma`, `github` and `explainer`, so tests replace GitHub and Gemini with fakes.
- Explain flow: validate → fetch PR with the user's token (authZ) → cache lookup by head SHA → fetch files → build a size-limited diff → Gemini
  (JSON schema output) → Zod validation → upsert → respond.

## 4. Operating it

| Need                    | How                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Health check            | `GET /api/health` → `{"status":"ok"}` (used by Docker `HEALTHCHECK` and Render)                                        |
| Logs                    | JSON lines on stdout: `request` (id, method, path, status, ms), `login`, `explained` (ms, diff size), `upstream error` |
| Trace one request       | Response header `X-Request-Id` matches `requestId` in the logs                                                         |
| Rotate `SESSION_SECRET` | Change it and restart: all sessions become invalid and users sign in again (tokens can't be decrypted)                 |
| Revoke a user's access  | They revoke the app on GitHub → the next API call gets 401 → their session is deleted automatically                    |
| DB migrations           | Applied automatically on container start (`prisma migrate deploy`) and by `npm run dev`                                |
| Backup                  | Copy the SQLite file (`/data/app.db` in Docker)                                                                        |

## 5. Known limitations

- SQLite and in-memory rate limits mean one instance only. For more, move to Postgres (change the Prisma provider and re-create migrations)
  and a Redis rate-limit store.
- Private repos need the broad `repo` OAuth scope (an OAuth App limitation); see SECURITY_REVIEW accepted risks.
- Very large PRs are truncated (8 000 chars per file, `MAX_DIFF_CHARS` overall); the UI warns when that happens.
- Gemini model names change over time; set `GEMINI_MODEL` if the default is retired.
- No E2E browser tests; UI is covered by component tests only.

## 6. Suggested next steps

1. Replace the OAuth App with a **GitHub App** (fine-grained, read-only permissions).
2. "Post as PR comment" button (needs write permission and an explicit user opt-in).
3. Jira: detect `ABC-123` in the PR title and show or link the ticket.
4. Streaming output; OpenTelemetry traces for GitHub and Gemini latency.
5. Playwright E2E test for the main flow, with GitHub and Gemini stubbed at the network level.

## 7. Demo script (about 5 minutes)

**Before the demo:** `npm run dev`, have a repo with 2–3 PRs ready (or use a public repo such as `expressjs/express`), and sign out.

1. **Problem (30 s).** "Reviewing a PR starts with _what does it do, what can break, what should I test?_ This app answers that in seconds."
2. **Login (45 s).** Click _Sign in with GitHub_. Mention: authorization-code flow with `state` + PKCE, server-side session, httpOnly
   cookie, and an encrypted token the browser never sees.
3. **Browse (30 s).** Your repos list (pagination), then type `expressjs/express` in _Open any public repository_. Open/Closed tabs.
4. **Explain (1 min).** Open a PR and click **✨ Explain this PR**. Walk through the summary, risk badge, risks and suggested tests.
5. **Cache (30 s).** Reload the page: the explanation appears instantly as a _Saved explanation_. Explain that the cache key is the head
   commit SHA, so a new push gives a new explanation. Click **↻ Regenerate** to force a fresh one.
6. **History (20 s).** The History tab shows past explanations, scoped to the signed-in user.
7. **Engineering (1.5 min).** Show quickly:
   - `docs/SPEC.md` and `CLAUDE.md` (the spec and rules the AI coded against)
   - `docs/openapi.yaml` in Swagger UI at http://localhost:3000/api/docs
   - `npm test`: 59 green tests, including IDOR, CSRF, OAuth state and prompt-injection tests
   - `docs/SECURITY_REVIEW.md`, `Dockerfile`, `.github/workflows/ci.yml`
8. **Close (15 s).** Limitations and next steps (section 5 and 6).

## 8. Syllabus coverage

| Day   | Topic                 | Where                                                                 |
| ----- | --------------------- | --------------------------------------------------------------------- |
| 1–3   | Runtimes, TS, React   | Node 26 ESM server, React 19 hooks (`useAsync`), strict TS            |
| 4     | REST & OpenAPI        | `docs/openapi.yaml`, status codes, pagination, error format           |
| 5     | DB & ORM              | Prisma schema, migrations, compound unique key, indexes               |
| 6     | AuthN/Z               | OAuth code flow + state + PKCE, sessions, per-user scoping            |
| 7     | Security              | helmet/CSP, CSRF origin check, Zod validation, secrets, `npm audit`   |
| 8     | GitHub integration    | `services/github.ts`: pagination, rate limits, retries, error mapping |
| 9     | MCP                   | `.mcp.json` GitHub MCP server for AI-assisted development             |
| 10    | Testing, Docker, CI   | Vitest/Supertest/RTL, Dockerfile, compose, GitHub Actions             |
| 11–12 | AI rules & guardrails | `CLAUDE.md`, prompt-injection defences, AI output schema validation   |
| 13–15 | Build                 | this repo                                                             |
