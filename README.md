# PR Explainer

Sign in with GitHub, pick a pull request, and get an **AI explanation from Google Gemini**: a plain-English summary, key changes, risks
(low/medium/high) and suggested tests. Explanations are saved per PR commit, so opening the same PR again is instant and free.

Built as the Days 13–15 project of the _Full Stack 2.0 (AI-Driven FDE)_ syllabus.

|                       |                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------- |
| Spec                  | [docs/SPEC.md](docs/SPEC.md)                                                                 |
| API contract          | [docs/openapi.yaml](docs/openapi.yaml) (Swagger UI at http://localhost:3000/api/docs in dev) |
| AI rules file         | [CLAUDE.md](CLAUDE.md)                                                                       |
| Security review       | [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md)                                           |
| Handoff & demo script | [docs/HANDOFF.md](docs/HANDOFF.md)                                                           |

**Stack:** React 19 + Vite · Node 26 + Express 5 · TypeScript · Prisma + SQLite · GitHub OAuth (state + PKCE) · Gemini (`@google/genai`)
· Zod · Vitest · Docker · GitHub Actions

---

## 1. Prerequisites

- **Node.js 26**. Check with `node -v`. With nvm for Windows: `nvm use 26.5.0` (once, as admin), or for one Git Bash session:
  `export PATH="/c/Users/<you>/AppData/Local/nvm/v26.5.0:$PATH"`
- A **GitHub account** (for the OAuth App)
- A **Gemini API key** from https://aistudio.google.com/apikey
- Optional: **Docker Desktop**, to run the production container

## 2. One-time setup

### a) Create a GitHub OAuth App

https://github.com/settings/developers → **OAuth Apps** → **New OAuth App**

| Field                      | Value                                 |
| -------------------------- | ------------------------------------- |
| Application name           | `PR Explainer (local)`                |
| Homepage URL               | `http://localhost:5173`               |
| Authorization callback URL | `http://localhost:5173/auth/callback` |

Click **Register application**, copy the **Client ID**, then **Generate a new client secret** and copy it.

### b) Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set:

| Variable                                    | Value                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | from step a                                                                                |
| `GEMINI_API_KEY`                            | your Gemini key                                                                            |
| `SESSION_SECRET`                            | output of `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `GITHUB_SCOPES`                             | leave `read:user` for public repos; use `read:user repo` to also explain **private** repos |
| `GEMINI_MODEL`                              | default `gemini-2.5-flash`; change it if your key uses another model                       |

### c) Install

```bash
npm install
```

## 3. Run (development)

```bash
npm run dev
```

This applies the database migrations (creates `server/prisma/dev.db`), then starts:

- the API on http://localhost:3000 (auto-reload)
- the UI on **http://localhost:5173**. Open this one; it proxies `/api` and `/auth` to the API.

Then: **Sign in with GitHub** → pick a repository (or type `owner/repo`, e.g. `facebook/react`) → pick a PR → **✨ Explain this PR**.

## 4. Test, build, format

| Command                           | What it does                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `npm test`                        | 59 tests (server API + unit, client UI). GitHub and Gemini are mocked, so no keys are needed                     |
| `npm run typecheck`               | TypeScript, both packages                                                                                        |
| `npm run check`                   | typecheck + tests + production build (what CI runs)                                                              |
| `npm run format` / `format:check` | Prettier                                                                                                         |
| `npm run build && npm start`      | production build served by Express on :3000 (set `NODE_ENV=production` and `APP_BASE_URL=http://localhost:3000`) |
| `npm run db:studio -w server`     | browse the database in Prisma Studio                                                                             |

## 5. Run with Docker

1. In your GitHub OAuth App, set the callback URL to `http://localhost:3000/auth/callback`. A second OAuth App for Docker also works.
2. `docker compose up --build`
3. Open http://localhost:3000

The compose file overrides `APP_BASE_URL` and `DATABASE_URL`. Data is kept in the `pr-explainer-data` volume.

## 6. Deploy (Render, free tier)

1. Push this folder to a GitHub repository.
2. Render → **New → Blueprint** → select the repo (uses `render.yaml`).
3. Set `APP_BASE_URL` (e.g. `https://pr-explainer.onrender.com`), `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `GEMINI_API_KEY`.
4. Create a **production** GitHub OAuth App with callback `https://<your-app>.onrender.com/auth/callback`.

On the free plan the SQLite file resets on each deploy, which is fine for a demo. See [docs/HANDOFF.md](docs/HANDOFF.md) for details.

## 7. Project layout

```
pr-explainer/
├─ server/                 Express API (TypeScript, Prisma)
│  ├─ src/                 app.ts, config.ts, middleware.ts, routes/, services/, lib/
│  ├─ prisma/              schema.prisma, migrations/
│  └─ test/                Vitest + Supertest
├─ client/                 React app (Vite)
│  ├─ src/                 api.ts, App.tsx, pages/, components/
│  └─ test/                React Testing Library
├─ docs/                   SPEC.md, openapi.yaml, SECURITY_REVIEW.md, HANDOFF.md
├─ .github/                CI workflow, Dependabot
├─ Dockerfile, docker-compose.yml, render.yaml
├─ CLAUDE.md               rules for AI coding assistants
└─ .mcp.json               optional GitHub MCP server for Claude Code
```

## 8. Troubleshooting

| Symptom                                                              | Fix                                                                                                                     |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `Invalid configuration … GITHUB_CLIENT_ID` on start                  | `.env` missing or incomplete; see step 2b                                                                               |
| GitHub says _"redirect_uri is not associated with this application"_ | The callback URL in the OAuth App must exactly equal `APP_BASE_URL` + `/auth/callback`                                  |
| Back on the login page with _"link expired or was tampered with"_    | Started login on one host (e.g. `127.0.0.1`) and returned on another (`localhost`). Use the same host as `APP_BASE_URL` |
| `404 Not found on GitHub` for a private repo                         | Set `GITHUB_SCOPES=read:user repo`, restart, sign out and sign in again                                                 |
| `Gemini request failed (HTTP 404)`                                   | The model name isn't available for your key; set `GEMINI_MODEL` (e.g. a newer Flash model)                              |
| `Gemini quota exceeded`                                              | Free-tier limit reached; wait or use another key                                                                        |
| `SyntaxError` / odd errors on `npm install`                          | You are on an old Node; run `node -v` and switch to 26                                                                  |
