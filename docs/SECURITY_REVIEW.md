# Security review (Day 15)

**Scope:** whole repo at v1.0 · **Date:** 2026-12-28 · **Method:** manual review of `server/src` and `client/src`, checked against the rules in
`CLAUDE.md` and OWASP Top 10 (2021), plus automated tests and `npm audit`.

## Summary

| Result                        | Count |
| ----------------------------- | ----- |
| ✅ Pass                       | 17    |
| ⚠️ Accepted risk (documented) | 4     |
| ❌ Open issue                 | 0     |

`npm audit`: **0 vulnerabilities**. Two transitive packages of the Prisma CLI (`effect`, `deepmerge-ts`) had high-severity advisories. They are
pinned to fixed versions through `overrides` in the root `package.json`.

## Checklist

| #   | Check (OWASP)                                   | Result | Evidence                                                                                                                      |
| --- | ----------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Secrets only in env, validated at startup (A05) | ✅     | `server/src/config.ts`; `.env` git-ignored; `.env.example` has no real values                                                 |
| 2   | No secrets in client bundle (A05)               | ✅     | Client only calls same-origin `/api`, `/auth`; no keys in `client/`                                                           |
| 3   | GitHub token encrypted at rest (A02)            | ✅     | AES-256-GCM + HKDF key, `lib/crypto.ts`; test: "token is stored encrypted"                                                    |
| 4   | Session ids unguessable; only hash stored (A07) | ✅     | 256-bit random, SHA-256 in DB, `services/sessions.ts`                                                                         |
| 5   | Cookie flags (A07)                              | ✅     | `HttpOnly`, `SameSite=Lax`, `Secure` + `__Host-` prefix in prod; test checks flags                                            |
| 6   | Session expiry & logout (A07)                   | ✅     | 7-day TTL, expired rows deleted on use; tests "expires sessions", "logs out"                                                  |
| 7   | OAuth CSRF & code interception (A07)            | ✅     | `state` (constant-time compare) + PKCE S256 + 10-min encrypted one-time `oauth_tx` cookie; test "mismatched state"            |
| 8   | CSRF on state-changing routes (A01)             | ✅     | `requireSameOrigin` + SameSite; tests "foreign origin", "no Origin"                                                           |
| 9   | Broken access control / IDOR (A01)              | ✅     | All queries scoped by `userId`; test "blocks IDOR" (Bob gets 404 for Alice's id)                                              |
| 10  | GitHub permission enforced (A01)                | ✅     | PR fetched with the user's token before explaining; test "does not call the AI when the user cannot see the PR"               |
| 11  | Input validation (A03)                          | ✅     | Zod on every param/query/body; `.strict()` body; `.`/`..` names rejected (would alter the upstream URL path)                  |
| 12  | SQL injection (A03)                             | ✅     | Prisma API only; `grep -r "queryRaw" server/src` → none                                                                       |
| 13  | XSS (A03)                                       | ✅     | No `dangerouslySetInnerHTML` anywhere; helmet CSP `script-src 'self'`; client test renders `<script>`/`<img onerror>` as text |
| 14  | Prompt injection (LLM01)                        | ✅     | Delimited + sanitised untrusted input, system rule, schema-constrained output, Zod validation, no tools; unit tests           |
| 15  | Insecure output handling (LLM02)                | ✅     | AI output only displayed as text; never executed, never used in queries/URLs                                                  |
| 16  | Abuse / cost (A04, LLM04)                       | ✅     | 300 req/15 min/IP, 10 explains/min/user, 10 kB JSON body limit, diff budget                                                   |
| 17  | Logging hygiene (A09)                           | ✅     | Logs method, path (no query), status, duration and request id only                                                            |
| 18  | Security headers (A05)                          | ✅     | helmet: CSP, HSTS, nosniff, frame-ancestors; `x-powered-by` off; test checks headers                                          |
| 19  | Container (A05)                                 | ✅     | Multi-stage build, non-root `node` user, no `.env` in image (`.dockerignore`)                                                 |
| 20  | Vulnerable dependencies (A06)                   | ✅     | `npm audit` in CI; Dependabot weekly                                                                                          |
| 21  | Error handling leaks (A05)                      | ✅     | Central handler, generic 500 message; Gemini/GitHub raw errors not forwarded                                                  |

## Accepted risks

| Risk                                                           | Why accepted                                           | Mitigation / future work                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| OAuth App scope `repo` (if enabled) grants **write** access    | GitHub OAuth Apps have no read-only private-repo scope | Default is `read:user` (public only). Future: GitHub App with read-only "Pull requests" + "Contents" permissions |
| In-memory rate-limit store                                     | Single instance is enough for v1                       | Use Redis store for multiple instances                                                                           |
| Swagger UI at `/api/docs` without helmet CSP (dev only)        | Swagger UI needs inline styles                         | Not mounted when `NODE_ENV=production`                                                                           |
| AI can still be _wrong_ or be partly steered by a crafted diff | Inherent to LLMs                                       | UI labels output as AI-generated; reviewers must read the diff; schema limits what the AI can return             |

## How to re-run

```bash
npm run check                         # typecheck + 59 tests + build
npm audit --omit=dev --audit-level=high
grep -rn "dangerouslySetInnerHTML\|queryRawUnsafe\|executeRawUnsafe" server/src client/src   # expect no output
```
