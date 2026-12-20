# Security Gate Report - PR #93 (shared ESLint/Prettier standard + sweep)

- Date: 2026-12-20
- Task: M0-6 / issue #82
- PR: #93 `chore(tooling): add shared ESLint and Prettier standard`
- Repository: C4mps41205/stem-vs-studio
- Base: `m0/cleanup-foundation` | Head: `3dfe95e` (`chore/issue-82-lint-format`)
- Gate owner: Security Lead (security team)
- Gate decision: **PASS**

## 1. Scope

Security review of:

- Root dev-only tooling package: `eslint 10.17.0`, `@eslint/js 10.0.1`, `typescript-eslint 8.76.0`, `eslint-plugin-vue 10.13.0`, `vue-eslint-parser 10.5.1`, `globals 17.15.0`, `prettier 3.10.3` (all MIT) plus a new root `package-lock.json` (1486 lines).
- New `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, README section.
- One-time Prettier sweep across `apps/api`, `apps/web` and `workers/audio-worker` (formatting only).
- Semantic fixes carried by the sweep: `console.log` -> logger (`apps/api/src/index.ts`, `db/migrate.ts`, `workers/audio-worker/src/worker.ts`), mailer SMTP-fallback logging, 7 `any` -> Express types in `auth.routes.ts`, `preserve-caught-error`, `prefer-const`, `no-useless-assignment`.
- Size: 124 files, +4634/-1532.

Out of scope: application feature behavior not touched by the above; QA test execution (already validated by the QA gate).

## 2. Threat model (summary)

Assets: developer/CI machines, repository and lockfile integrity, credentials and token-bearing mail bodies, auth session behavior, tenant data indirectly reachable through auth code.

Actors: malicious or compromised npm package/registry; contributor hiding a logic change inside a "formatting-only" diff; anonymous or authenticated user triggering mail/log paths; operator with a misconfigured environment.

Trust boundaries and entry points:
- npm registry -> root `package-lock.json` -> `node_modules` -> developer/CI execution (install-time code, provenance, licenses).
- Lint/format tooling -> source transformations (could silently weaken checks or alter logic).
- App code -> log sinks (`pino` stdout, in-memory logs viewer) for token-bearing mail content.
- Env -> `config.ts` schema (`NODE_ENV`, `LOG_LEVEL`) -> mailer logging branch.
- HTTP -> `auth.routes.ts` handlers (typing refactor).

STRIDE focus: Tampering (supply chain, hidden diff), Information disclosure (mail tokens in logs), Elevation of privilege (install scripts), Spoofing (registry source), Repudiation/Business-logic weakening (auth refactor).

## 3. Specialists involved

Planned team: dependency-auditor, appsec-auditor, auth-security-auditor, infra-secrets-auditor, web-client-auditor, pentest-verifier.

Actual: this execution environment exposes no subagent/Task tool, so the Security Lead performed the dependency, AppSec, auth, secrets and client checks directly. No dynamic pentest was run; the change is dev tooling plus a logging branch, and script execution outside `security/reports/` is not available in this environment. This limitation is recorded rather than simulated.

## 4. Findings

| ID | Title | Severity | CVSS | CWE | CVE/GHSA | Location | Status |
|----|-------|----------|------|-----|----------|----------|--------|
| SEC-93-01 | Mail-fallback token logging has no automated regression test | Low | - | CWE-532 | - | apps/api/src/lib/mailer.ts:32-44 | Open (follow-up) |
| SEC-93-02 | Residual body logging when NODE_ENV=development and LOG_LEVEL=debug | Info | - | CWE-532 | - | apps/api/src/lib/mailer.ts:40-42 | Accepted (by design) |
| SEC-93-03 | New tooling engines require Node ^20.19/^22.13 while docs state >= 20 | Info | - | - | - | package.json, README.md | Open (non-security) |

No Critical, High or Medium findings.

### SEC-93-01 - no mail-fallback regression test (Low)

- Description: `auth-validation.md` asserts "SMTP fallback does not print token-bearing content", but no test exercises `sendMail`'s fallback branch; `sendMail` is mocked in all auth tests. A future regression could silently log token-bearing bodies again.
- Evidence: `Get-ChildItem -Recurse -Filter '*mailer*' apps` returns only `apps/api/src/lib/mailer.ts`; `sendMail` appears only as `vi.fn()` in `auth.service.test.ts` and as a mock in `auth.integration.test.ts`.
- Impact: process gap, not a present vulnerability (current code verified correct below).
- Recommendation: unit test asserting that with `NODE_ENV=production` (or unset) the fallback logs neither `text` nor the token, and with `NODE_ENV=development` the body is emitted only at `debug`.

### SEC-93-02 - residual dev logging (Info, accepted)

- The body (containing verification/reset URLs with tokens) is logged only when `env.NODE_ENV === "development"` **and** the level is `debug`. `NODE_ENV` is enum-validated (`development|test|production`, default `development`) and `LOG_LEVEL` defaults to `info`, so production requires two independent misconfigurations to expose it. This is a strict improvement over the base, which logged the body unconditionally.
- Hardening option: strip the token from the URL before logging, or gate on `NODE_ENV !== "production"` plus an explicit opt-in flag.

### SEC-93-03 - Node engine mismatch (Info, non-security)

- `eslint`/`@eslint/js` declare `^20.19.0 || ^22.13.0 || >=24`; several transitive packages require >= 22.18. README says Node >= 20. Current environment Node 22.17.0 satisfies the direct deps. npm emits an engine warning but does not fail on Node 20.0-20.18. Developer-experience note for the DevOps/QA gate, not a security issue.

## 5. Verification detail

- Formatting sweep (semantic equivalence): extracted the base tree (`git archive m0/cleanup-foundation`), ran the PR's Prettier 3.10.3 + `.prettierrc.json` over it, and diffed every changed file against head (`-w`, CRLF-normalized). Every file matched except the intended deltas, each reviewed:
  - `apps/api/src/index.ts`, `db/migrate.ts`, `workers/audio-worker/src/worker.ts`: `console.log` -> logger/`process.stdout.write` with identical data and newline.
  - `apps/api/src/lib/mailer.ts`: the fallback logging change (below).
  - `apps/api/src/modules/auth/auth.routes.ts`: `any` -> `Request`/`Response` (7 sites) and the login/refresh destructuring refactor.
  - `apps/api/src/modules/auth/auth.service.ts`: removed an unused `let payload` assignment (`verifyRefreshToken` is still called in the same try/catch; the value was never read afterwards).
  - `apps/web/src/services/logger.ts`: `let buffer` -> `const buffer` (never reassigned, verified by search).
  - `apps/web/src/services/recording.ts`: `let result` -> const IIFE with `try/finally`; teardown still runs on throw and the exception still propagates before assignment.
  - `workers/audio-worker/src/processor-client.ts`: `new Error(msg, { cause: error })`; message unchanged, `serializeError` does not read `cause`.
  - `apps/web/src/components/Timeline.vue`: attribute ordering only.
  - Test-file diffs: Prettier line joins and `(await x)` -> `await x`; no assertions removed.
  - `README.md`: documentation addition.
- Mailer information disclosure: read `apps/api/src/lib/mailer.ts` at head. Warning logs only `to` and `subject`; `payload.text` is the only body sink and is gated on `NODE_ENV === "development"` at `debug`. No other log call references the mail body. `pino` redaction does not cover `text`, hence SEC-93-02.
- Auth routes: `meta`, `getRefreshToken`, `setRefreshCookie`, `clearRefreshCookie`, `handleError` keep identical bodies with narrower types. Login: base stripped `refreshToken` when present and set the cookie only when truthy; head does the same inside `if ("refreshToken" in result)` and returns, otherwise sends the result unchanged - equivalent for both the 2FA challenge and full-session shapes. Refresh: destructuring order moved but `refreshToken` is still set as cookie and removed from the response. No authz/authn or cookie attributes (`httpOnly`, `secure` in production, `sameSite=lax`, `path`) changed.
- Supply chain: all `resolved` URLs in the root lock point to `https://registry.npmjs.org/` with `sha512` integrity; no git/http dependencies; no `hasInstallScript` entries and no `scripts` in the lock; `npm ls --depth=0` matches the seven declared packages. Direct deps are MIT; transitive licenses are permissive only (MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, BlueOak-1.0.0) - no copyleft.
- npm audit (root, all 105 dev deps): `vulnerabilities: {}` - 0 low/moderate/high/critical.
- ESLint config: enables `no-console: error`, `@typescript-eslint/no-explicit-any: error`, `no-unused-vars`; only stylistic Vue rules (`max-attributes-per-line`, html indent/newline/quotes/self-closing) are disabled in favor of Prettier, plus `vue/multi-word-component-names` for the `Timeline.vue` placeholder. No security-relevant rule disabled and no `eslint-disable` added in the PR.
- Secrets: scanned all added diff lines for private keys, AWS/GitHub/Slack/OpenAI-style tokens and hardcoded credentials; matches were only pre-existing test fixtures (`"SUPER-SECRET"`, `Password123!`, `correct-password`). No real secrets introduced.

## 6. Coverage checklist

| Check | Result |
|-------|--------|
| Threat model | Done |
| Formatting sweep semantic equivalence | Done (Prettier-normalized diff) |
| Mailer production logging path | Done (static) |
| Auth routes typing refactor | Done |
| Lockfile provenance / integrity | Done |
| Install scripts in new dependency tree | Done (none) |
| Licenses | Done |
| npm audit (root) | Done (0) |
| Secrets in diff | Done |
| ESLint rule weakening | Done |
| Dynamic verification | Not performed (dev tooling change; no script execution outside report dir) |
| Subagent delegation | Not available in this environment |

Unexplained gaps: none blocking.

## 7. Tools and versions

- Node v22.17.0, npm 10.9.2, Prettier 3.10.3, gh CLI (authenticated), git.
- `npm audit --json`, `npm ls`, `git archive`, `git diff --no-index`, Prettier `--write` on a temp base extract.

## 8. Remediation plan

| Priority | Item |
|----------|------|
| Low (follow-up) | SEC-93-01: add a unit test for mail-fallback logging in production/development. |
| Trivial | SEC-93-02: optional token redaction in the dev body log. |
| Trivial | SEC-93-03: align README Node version with tooling engines (DevOps/QA). |

## 9. Gate decision

**PASS** - no Critical/High/Medium findings. The dependency set is dev-only, integrity-pinned to the public registry, install-script-free and audit-clean; the mailer no longer logs token-bearing bodies in production; the auth typing refactor is behavior-preserving; and the formatting sweep was proven to contain no hidden logic changes beyond the reviewed semantic fixes.

## 10. Pending items

- SEC-93-01 test follow-up (not blocking).
- Subagent delegation and dynamic verification were unavailable in this environment (recorded above).
- Final merge is owned by the QA gate; the Security Lead does not merge.
