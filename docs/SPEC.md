# PR Explainer — Product & Technical Specification

|                      |                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------- |
| **Version**          | 1.0                                                                                           |
| **Date**             | 2026-12-28                                                                                    |
| **Status**           | Implemented (v1)                                                                              |
| **Syllabus mapping** | Full Stack 2.0, Days 13–15 (spec & scaffold → features & integrations → harden, deploy, demo) |

---

## 1. Problem & goal

Reviewing a pull request starts with the same questions every time: _What does this change do? What could break? What should I test?_
**PR Explainer** answers those questions automatically. A developer signs in with GitHub, picks a repository and a pull request, and the app uses **Google Gemini** to produce a structured, reviewer-friendly explanation of the diff. Explanations are saved, so re-opening the same PR (at the same commit) costs no AI call.

### Goals (v1)

1. Sign in with GitHub (OAuth 2.0 authorization-code flow with `state` + PKCE).
2. List the signed-in user's repositories, and open any public repository by `owner/repo`.
3. List pull requests (open / closed) of a repository, with pagination.
4. Generate an AI explanation for a PR: summary, key changes, risks (with level), suggested tests, overall risk.
5. Cache explanations per user per PR **head commit** (a new push → new explanation).
6. Show the user's explanation history.
7. Be secure by default, tested, containerised, CI-checked, and deployable.

### Non-goals (v1)

- Posting comments back to GitHub (the app is **read-only** towards GitHub).
- Jira integration, webhooks, background jobs.
- Teams/organisations, sharing explanations between users.
- Streaming AI responses.

---

## 2. Users & user stories

| #    | As a…     | I want to…                                              | So that…                                     |
| ---- | --------- | ------------------------------------------------------- | -------------------------------------------- |
| US-1 | developer | sign in with my GitHub account                          | I don't need another password                |
| US-2 | developer | see my repositories, most recently updated first        | I can quickly find the project I'm reviewing |
| US-3 | developer | type `owner/repo` to open any public repository         | I can review open-source PRs                 |
| US-4 | reviewer  | see open/closed PRs of a repo                           | I can pick the one to review                 |
| US-5 | reviewer  | click **Explain** and get summary, risks and test ideas | I can review faster and more safely          |
| US-6 | reviewer  | get the saved explanation instantly next time           | I don't wait or spend AI quota twice         |
| US-7 | reviewer  | force **Regenerate**                                    | I can get a fresh take                       |
| US-8 | developer | see my past explanations                                | I can come back to earlier reviews           |
| US-9 | developer | sign out                                                | my session is ended on this device           |

### Acceptance criteria (selected)

- **AC-1** Unauthenticated calls to `/api/*` (except `/api/health`, `/api/openapi.yaml`) return `401`.
- **AC-2** OAuth callback with a missing/mismatched `state` is rejected and no session is created.
- **AC-3** Explaining the same PR at the same `headSha` twice calls Gemini once; the 2nd response has `cached: true`.
- **AC-4** A user can never read another user's explanation (`GET /api/explanations/:id` → `404`).
- **AC-5** Diffs larger than the budget are truncated and the response says `truncated: true`.
- **AC-6** AI output that does not match the schema is rejected (`502 AI_BAD_OUTPUT`), never stored.
- **AC-7** HTML/script inside AI output or PR titles is displayed as text, never executed.
- **AC-8** State-changing requests (`POST`) from a foreign `Origin` are rejected with `403`.

---

## 3. Architecture

```
┌──────────────────────┐   same origin (cookie: sid)   ┌───────────────────────────────┐
│  React + TS (Vite)   │ ────────── /api, /auth ─────▶ │  Node.js + Express 5 + TS     │
│  client/             │                               │  server/                      │
└──────────────────────┘                               │  ├─ auth (GitHub OAuth+PKCE)  │
                                                       │  ├─ GitHub REST client        │──▶ api.github.com
                                                       │  ├─ Gemini explainer          │──▶ Gemini API
                                                       │  └─ Prisma ORM                │──▶ SQLite
                                                       └───────────────────────────────┘
```

- **Dev:** Vite dev server on `:5173` proxies `/api` and `/auth` to Express on `:3000` → browser sees a single origin.
- **Prod / Docker:** Express serves the built React app _and_ the API on one port (`:3000`). No CORS needed.
- **Secrets** (GitHub client secret, Gemini key, session secret) live **only** on the server.
- The browser never sees the GitHub access token; it only holds an opaque session cookie.

### Tech stack

| Layer           | Choice                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| Frontend        | React 19, TypeScript, Vite, React Router                                                                  |
| Backend         | Node.js 26, Express 5, TypeScript (ESM)                                                                   |
| Validation      | Zod (request params/body, AI output)                                                                      |
| Database        | SQLite via Prisma ORM 6 (Postgres-ready by changing the provider)                                         |
| Auth            | GitHub OAuth App, authorization code + `state` + PKCE (S256), server-side sessions                        |
| Integration     | GitHub REST API v3 (custom thin client: pagination, rate-limit handling, retries)                         |
| AI              | Google Gemini via `@google/genai`, model `gemini-2.5-flash` (configurable), JSON-schema structured output |
| Security        | helmet (CSP etc.), express-rate-limit, Origin check (CSRF), AES-256-GCM token encryption                  |
| Tests           | Vitest + Supertest (server), Vitest + React Testing Library (client)                                      |
| Ops             | Docker (multi-stage), docker-compose, GitHub Actions CI, Render blueprint                                 |
| API docs        | OpenAPI 3.1 (`docs/openapi.yaml`), Swagger UI at `/api/docs` (dev)                                        |
| AI dev workflow | `CLAUDE.md` rules file, optional GitHub MCP server (`.mcp.json`)                                          |

---

## 4. Data model

```prisma
model User {
  id           String        @id @default(cuid())
  githubId     Int           @unique
  login        String
  avatarUrl    String?
  createdAt    DateTime      @default(now())
  updatedAt    DateTime      @updatedAt
  sessions     Session[]
  explanations Explanation[]
}

model Session {
  id             String   @id          // SHA-256 hash of the cookie value (raw value never stored)
  userId         String
  accessTokenEnc String                // GitHub token, AES-256-GCM encrypted
  expiresAt      DateTime
  createdAt      DateTime @default(now())
  user           User     @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model Explanation {
  id           String   @id @default(cuid())
  userId       String
  owner        String
  repo         String
  prNumber     Int
  prTitle      String
  headSha      String
  content      String   // JSON (validated by Zod on write and read)
  truncated    Boolean  @default(false)
  filesChanged Int
  model        String
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([userId, owner, repo, prNumber, headSha])
  @@index([userId, createdAt])
}
```

### Explanation `content` shape (AI output contract)

```json
{
  "summary": "2–4 sentence plain-English summary",
  "keyChanges": ["…", "…"],
  "risks": [{ "level": "low|medium|high", "description": "…" }],
  "suggestedTests": ["…"],
  "overallRisk": "low|medium|high"
}
```

Limits enforced by Zod: summary ≤ 1500 chars, ≤ 10 items per list, each item ≤ 500 chars.

---

## 5. API contract (summary)

Full contract: [`docs/openapi.yaml`](./openapi.yaml). All errors use `{ "error": { "code": "STRING", "message": "…" } }`.

| Method | Path                                                       | Auth   | Description                                 |
| ------ | ---------------------------------------------------------- | ------ | ------------------------------------------- |
| GET    | `/api/health`                                              | –      | Liveness probe `{ status: "ok" }`           |
| GET    | `/auth/login`                                              | –      | Starts GitHub OAuth (302 to GitHub)         |
| GET    | `/auth/callback`                                           | –      | OAuth callback; creates session; 302 to `/` |
| POST   | `/auth/logout`                                             | cookie | Deletes session; 204                        |
| GET    | `/api/me`                                                  | cookie | Current user                                |
| GET    | `/api/repos?page=`                                         | cookie | User's repos (30/page)                      |
| GET    | `/api/repos/{owner}/{repo}/pulls?state=open\|closed&page=` | cookie | PRs (20/page)                               |
| GET    | `/api/repos/{owner}/{repo}/pulls/{number}`                 | cookie | PR details (+ cached explanation if any)    |
| POST   | `/api/repos/{owner}/{repo}/pulls/{number}/explain`         | cookie | Body `{ refresh?: boolean }` → explanation  |
| GET    | `/api/explanations?page=`                                  | cookie | Current user's history (20/page)            |
| GET    | `/api/explanations/{id}`                                   | cookie | One explanation (owner only)                |

Paginated responses: `{ items: [...], page: number, hasNextPage: boolean }`.

### Status codes

`200` OK · `204` no content · `302` redirect · `400 VALIDATION_ERROR` · `401 UNAUTHENTICATED` · `403 FORBIDDEN_ORIGIN` / `GITHUB_FORBIDDEN` · `404 NOT_FOUND` · `429 RATE_LIMITED` · `502 GITHUB_ERROR` / `AI_ERROR` / `AI_BAD_OUTPUT` · `500 INTERNAL`.

---

## 6. Key flows

### 6.1 Login (OAuth 2.0 authorization code + state + PKCE)

1. `GET /auth/login` → server creates random `state` and PKCE `code_verifier`; stores both in a short-lived (10 min) **encrypted, httpOnly** cookie `oauth_tx`; redirects to GitHub `authorize` with `state`, `code_challenge` (S256), `scope`.
2. GitHub redirects to `/auth/callback?code&state`.
3. Server decrypts `oauth_tx`, checks expiry and `state` (constant-time compare), exchanges `code` + `code_verifier` for an access token.
4. Server fetches `/user`, upserts `User`, creates `Session` (stores SHA-256 of the random cookie value + encrypted token), sets cookie `sid` (`HttpOnly`, `SameSite=Lax`, `Secure` in prod, 7-day TTL), clears `oauth_tx`, redirects to `/`.

> GitHub OAuth Apps return an OAuth 2.0 access token, not an OIDC ID token. The flow follows the same authorization-code pattern the syllabus covers for OIDC. If the access token is revoked, the next GitHub call returns 401 → the session is deleted and the UI shows the login page.

### 6.2 Explain a PR

1. Validate `owner`, `repo` (`^[A-Za-z0-9._-]{1,100}$`), `number` (positive int), body.
2. **AuthZ:** fetch the PR from GitHub _with the user's token_ → proves the user can see it; gives `headSha`.
3. If `refresh` is not true, look up `Explanation(userId, owner, repo, number, headSha)` → return with `cached: true`.
4. Fetch changed files (`/pulls/{n}/files`, up to 3 pages × 100). Build a diff text:
   - skip files without a patch (binary/too large) and lock files — they are listed by name only;
   - cap each file at 8 000 chars and the whole diff at `MAX_DIFF_CHARS` (default 60 000) → `truncated` flag.
5. Call Gemini with a system instruction + PR metadata + the diff inside `<pr_diff>` delimiters, `responseMimeType: application/json` and a `responseSchema`.
6. Parse & validate with Zod. Invalid → `502 AI_BAD_OUTPUT` (not stored).
7. Upsert the explanation and return it with `cached: false`.

---

## 7. Security requirements (Day 7 & Day 12 rules)

| ID   | Requirement                             | Implementation                                                                                                                                                                                              |
| ---- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-1  | No secrets in code or client bundle     | `.env` (git-ignored), `.env.example`, config validated by Zod at startup                                                                                                                                    |
| S-2  | GitHub tokens protected at rest         | AES-256-GCM, key derived via HKDF from `SESSION_SECRET`                                                                                                                                                     |
| S-3  | Session cookies not stealable/forgeable | 256-bit random, `HttpOnly`, `SameSite=Lax`, `Secure` (prod); only the hash is stored                                                                                                                        |
| S-4  | CSRF                                    | SameSite cookies + `Origin` must equal `APP_BASE_URL` for non-GET requests                                                                                                                                  |
| S-5  | OAuth CSRF / code interception          | `state` + PKCE S256                                                                                                                                                                                         |
| S-6  | Input validation                        | Zod on every param/body/query                                                                                                                                                                               |
| S-7  | SQL injection                           | Prisma parameterised queries only; no raw SQL                                                                                                                                                               |
| S-8  | XSS                                     | React text rendering only (no `dangerouslySetInnerHTML`), helmet CSP                                                                                                                                        |
| S-9  | Broken access control / IDOR            | Every DB query scoped by `userId`; GitHub access re-checked with user token before explaining                                                                                                               |
| S-10 | Prompt injection                        | Diff treated as untrusted data (delimited, closing tag stripped), system instruction forbids following embedded instructions, schema-constrained output, no tools given to the model, output never executed |
| S-11 | Abuse / cost control                    | Rate limits: 300 req / 15 min per IP; 10 explains / min per user; diff size cap                                                                                                                             |
| S-12 | Least privilege                         | Default OAuth scope `read:user` (public repos). `repo` is opt-in via `GITHUB_SCOPES` for private repos                                                                                                      |
| S-13 | Safe logging                            | Structured logs of method/path/status/duration only — no query strings, tokens, cookies or diffs                                                                                                            |
| S-14 | Dependency hygiene                      | `npm audit` in CI, Dependabot config                                                                                                                                                                        |
| S-15 | Container hardening                     | Multi-stage image, runs as non-root `node` user                                                                                                                                                             |

---

## 8. Configuration

| Variable               | Required | Default            | Notes                                                                     |
| ---------------------- | -------- | ------------------ | ------------------------------------------------------------------------- |
| `PORT`                 | no       | `3000`             |                                                                           |
| `NODE_ENV`             | no       | `development`      | `production` enables `Secure` cookies, static client serving, trust proxy |
| `APP_BASE_URL`         | yes      | –                  | Public URL the browser uses, e.g. `http://localhost:5173` (dev)           |
| `DATABASE_URL`         | yes      | –                  | e.g. `file:./dev.db`                                                      |
| `SESSION_SECRET`       | yes      | –                  | ≥ 32 chars random                                                         |
| `GITHUB_CLIENT_ID`     | yes      | –                  | GitHub OAuth App                                                          |
| `GITHUB_CLIENT_SECRET` | yes      | –                  | GitHub OAuth App                                                          |
| `GITHUB_SCOPES`        | no       | `read:user`        | add `repo` for private repos                                              |
| `GEMINI_API_KEY`       | yes      | –                  | Google AI Studio key                                                      |
| `GEMINI_MODEL`         | no       | `gemini-2.5-flash` |                                                                           |
| `MAX_DIFF_CHARS`       | no       | `60000`            | Diff budget sent to the model                                             |

OAuth callback URL to register in GitHub: `${APP_BASE_URL}/auth/callback`.

---

## 9. UI

| Route                               | Screen                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| `/` (signed out)                    | Login card with **Sign in with GitHub**                                                |
| `/` (signed in)                     | "Your repositories" list + "Open owner/repo" box + pagination                          |
| `/repos/:owner/:repo`               | PR list with Open/Closed tabs + pagination                                             |
| `/repos/:owner/:repo/pulls/:number` | PR header (title, author, +/-, files) + **Explain** / **Regenerate**, explanation card |
| `/history`                          | Past explanations                                                                      |
| `/history/:id`                      | Saved explanation                                                                      |

The explanation card shows: overall risk badge, summary, key changes, risks (coloured by level), suggested tests, model name, generated time, "cached" and "diff truncated" notices.

---

## 10. Testing strategy (test pyramid)

| Level             | Tool                                     | What                                                                                                                                                    |
| ----------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit              | Vitest                                   | token encryption round-trip & tamper detection, PKCE, diff builder (skip/truncate), prompt sanitising, AI output schema                                 |
| API / integration | Vitest + Supertest + real SQLite test DB | auth required, OAuth state mismatch, callback happy path, Origin check, repos/pulls proxying, explain + cache + refresh, bad AI output, IDOR on history |
| UI                | Vitest + React Testing Library           | login screen, explanation card rendering, HTML in AI output rendered as text                                                                            |

External services (GitHub, Gemini) are **always mocked** in tests through dependency injection (`createApp(deps)`); tests never need real keys.

---

## 11. Delivery: Docker, CI, deploy

- **Dockerfile:** multi-stage (build → slim runtime), non-root, runs `prisma migrate deploy` then starts the server. SQLite file on volume `/data`.
- **docker-compose.yml:** one service, `.env` file, port `3000`, named volume.
- **CI (`.github/workflows/ci.yml`):** on push/PR → `npm ci` → Prisma generate → typecheck → tests → build → `npm audit --omit=dev --audit-level=high` → Docker build.
- **Deploy:** `render.yaml` blueprint (Docker web service). Any Docker host works.

---

## 12. Day-by-day plan (syllabus mapping)

| Day                          | Deliverables                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 13 – Spec & scaffold         | This spec, `CLAUDE.md` rules, Prisma data model + migration, `openapi.yaml`, monorepo scaffold (server/client) |
| 14 – Features & integrations | OAuth login, GitHub REST integration, Gemini explainer, React UI, tests alongside                              |
| 15 – Harden, deploy, demo    | `docs/SECURITY_REVIEW.md`, Dockerfile/compose, CI, Render blueprint, `docs/HANDOFF.md` (incl. demo script)     |

## 13. Future work

- GitHub App with fine-grained read-only permissions instead of OAuth App `repo` scope.
- Post the explanation as a PR comment (opt-in, needs write scope).
- Jira integration: link explanation to the ticket in the PR title.
- Postgres + Redis session store for multi-instance deploys.
- Streaming responses; OpenTelemetry traces.
