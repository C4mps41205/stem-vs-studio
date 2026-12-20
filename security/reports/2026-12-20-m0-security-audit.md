# Security Audit - Milestone M0 (final PR to main)

- Date: 2026-12-20
- Gate owner: Security Lead (security team)
- Gate decision: **PASS**
- Repository: `C:\Users\Lucas\Documents\stem-vs-studio` (GitHub `C4mps41205/stem-vs-studio`)
- Branch / scope: `m0/cleanup-foundation` ahead of `main` (range `main..m0/cleanup-foundation`)
- Head audited: `ab37fad20e8e06b128472c799198cf43737a0ac2` (10 commits, merge-base `7e780e6`)
- Deliverable: this report only. No source code was edited; nothing was committed or pushed.

## 1. Scope

The whole M0 delta, not a single PR:

| PR | Commit | Area |
|----|--------|------|
| #87 | 1624533 | Dead Python removed from `workers/audio-worker` |
| #88 | e8a1a2f | Placeholder marking (`Timeline.vue`, `CueEditor.vue`) |
| #89 | dccddd5 | `.gitignore` dedupe and env-rule comments |
| #90 | 557ea41 | zod 3 -> 4.6.7 (GHSA-mrhx-c7xc-m3w5) |
| #92 | 311b6fc | Auth service/route tests, disposable Postgres integration, jobs service tests, migrate BOM fix |
| #93 | 7197f54 | Shared ESLint/Prettier, `console.log` -> logger, mailer token-log hardening, `any` -> Express types |
| #94 | ec4e57c | `ProjectWorkspaceView` split into 6 composables + 2 components |
| #91 | db5c1d2 | Timeline/export stubs return 501 after an ownership check |
| #95 | 229a7b8 | CI rewrite (lint, audit fail-high, coverage, Postgres service, Docker builds) |
| #96 | ab37fad | Docs sync |

Size: 149 files, +15635 / -10796 lines.

Out of scope: application features not touched by the delta, prior merged PRs (already audited - reports exist in this directory), production deployment, and remote PR state. `gh` commands are not permitted in this execution environment, so the audit was performed on the local branch head; the remote head is assumed to match `ab37fad` as stated by the maintainer.

## 2. Threat model of the delta (STRIDE)

Assets:
- User accounts, passwords and password hashes, access/refresh/reset/verification tokens and TOTP secrets.
- Uploaded audio, stems, recorded takes, exports and their signed storage URLs.
- Job state and tenant-scoped rows (`user_id` / `project.user_id`).
- Repository and CI integrity, developer/CI machines, dependency supply chain.
- The diagnostic log stream and the system logs viewer.

Actors:
- Anonymous internet user; authenticated user; a different tenant; malicious uploaded file; compromised/malicious npm dependency or GitHub Action; a developer or agent running tooling locally.

Trust boundaries touched by M0:
1. Browser -> API (`credentials: include`, bearer token in memory; refresh cookie).
2. Browser -> S3/MinIO signed URL (`credentials: omit` - cookies must not leak to storage).
3. Mailer -> log sinks (token-bearing bodies must never reach production logs).
4. API -> PostgreSQL (migration runner, integration harness).
5. Developer machine / CI -> npm registry (new shared tooling, coverage provider).
6. PR code -> GitHub Actions runner (new CI workflow).
7. ProjectWorkspaceView -> extracted composables/components (same browser trust boundary, behavior must be preserved).

STRIDE focus: Information disclosure (mail tokens in logs, PII in reports/logs), Tampering (supply chain, hidden logic changes in the formatting sweep, migration file handling), Elevation of privilege (CI token, install scripts), Spoofing (registry provenance, action tags), Denial of service (zod memory exhaustion, semver/glob ReDoS), Repudiation (audit logging of auth events).

## 3. Specialists involved

No subagent/Task tool is available in this execution environment, so the specialist team could not be delegated to. The Security Lead performed each area inline: AppSec (API routes/services, 501 stubs, auth typing), Auth/session (mailer, refresh/reset flows), Data security (migrations, disposable DB), Dependency/supply chain (audits, lockfiles, licenses, install scripts), Infra/secrets (CI, env hygiene, reports directory), Web client (workspace split, object URLs, DOM/aria). `pentest-verifier` was also unavailable; dynamic verification was performed directly by the Security Lead (see section 5). This limitation is recorded, not simulated.

## 4. Findings summary

| ID | Title | Severity | CVSS | CWE | CVE/GHSA | Location | Status |
|----|-------|----------|------|-----|----------|----------|--------|
| SEC-M0-01 | Mail-fallback token logging has no automated regression test | Low | not scored (process risk) | CWE-532 | - | `apps/api/src/lib/mailer.ts:33-46` | Open (follow-up) |
| SEC-M0-02 | GitHub Actions (and Postgres image) pinned by mutable tags, not SHAs | Low | not scored (hardening) | CWE-829 | - | `.github/workflows/ci.yml` | Open (hardening) |
| SEC-M0-03 | Web dev-toolchain advisories (glob, minimatch) | Info (npm: moderate) | not scored | - | GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g, GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 | `apps/web/package-lock.json` | Accepted (pre-existing, dev-only) |
| SEC-M0-04 | node-semver ReDoS reachable only through bullmq internals | Info (npm: moderate) | not scored | - | GHSA-rfgr-cjwv-66j6 | `workers/audio-worker/package-lock.json` | Accepted (pre-existing) |
| SEC-M0-05 | Coverage transitives require Node >= 22 while `engines` declares >= 20 | Info | - | - | - | `package.json`, lockfiles | Open (DevOps) |
| SEC-M0-06 | Local username path (`C:\Users\Lucas`) in README and one report | Info | - | - | - | `README.md:176`, `security/reports/2026-12-18-issue63-system-logs-viewer-security.md:6` | Accepted (low sensitivity) |
| SEC-M0-07 | Recipient address and subject logged at warn when SMTP is unconfigured in production | Info | - | CWE-532 | - | `apps/api/src/lib/mailer.ts:36-40` | Accepted |
| SEC-M0-08 | Refresh cookie `maxAge` hardcoded to 30 days, decoupled from `REFRESH_TOKEN_TTL_DAYS` | Info | - | CWE-613 | - | `apps/api/src/modules/auth/auth.routes.ts:46-53` | Accepted |

Counts: Critical 0, High 0, Medium 0, Low 2, Info 6.

Resolved in this milestone:
- **GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404 (zod, GitHub severity High)**: fixed. `zod@4.6.7` is installed (advisory fixed in 4.6.6); `npm audit` in `apps/api` reports 0 vulnerabilities.
- **SEC-95-02 (API CI job red: unhandled PostgreSQL 57P01 during integration teardown)**: appears fixed at head. The teardown now retries `DROP DATABASE` without `FORCE` instead of terminating sockets; the integration suite was executed locally against a disposable database and passed (section 5). CI re-run on the final PR is still the authoritative confirmation.

## 5. Detailed findings

### SEC-M0-01 - Mail-fallback token logging has no automated regression test (Low)

- Confidence: High.
- Location: `apps/api/src/lib/mailer.ts:33-46` (no `mailer.test.ts` exists).
- Description: `docs/auth-validation.md` asserts "SMTP fallback does not print token-bearing content", but no test exercises the fallback branch; `sendMail` is mocked in every auth test. A future regression could silently log token-bearing bodies again.
- Evidence: `getLogger().warn({ to, subject }, ...)` is unconditional, the body sink is gated on `env.NODE_ENV === "development"` at `debug` level (`mailer.ts:36-44`); `glob apps/api/src/lib/*mailer*` returns only `mailer.ts`.
- Impact: process risk only - a future regression would re-introduce token disclosure.
- Remediation: unit test asserting that with `NODE_ENV=production` (or unset) the fallback logs neither `text` nor the token, and with `NODE_ENV=development` the body is emitted only at `debug`.

### SEC-M0-02 - GitHub Actions pinned by mutable tags (Low)

- Confidence: High.
- Location: `.github/workflows/ci.yml` (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/setup-python@v5`, `postgres:16-alpine`).
- Description: a compromised or re-pointed tag would execute attacker-controlled code with the workflow token and repository contents.
- Evidence: workflow text reviewed at head; no SHA pins.
- Impact: limited by `permissions: contents: read`, no repository secrets referenced, and ephemeral GitHub-hosted runners.
- Remediation: pin actions to commit SHAs (and optionally the Postgres image to a digest).

### SEC-M0-03 - Web dev-toolchain advisories (Info in context; npm reports moderate)

- Confidence: High on reachability.
- Location: `apps/web/package-lock.json` - `glob`/`minimatch` via `@vue/test-utils -> js-beautify -> editorconfig/glob` and `vue-tsc -> @vue/language-core`.
- Description: ReDoS / ignore-pattern bypass advisories in glob and minimatch. These packages are dev-only, never shipped in the Vite bundle (`npm run build` output contains no glob/minimatch), and require running test/type tooling against attacker-controlled file patterns.
- Evidence: `npm audit` in `apps/web` -> 7 moderate; production build succeeds.
- Remediation: upgrade `vue-tsc` / `@vue/test-utils` when compatible releases land; track, do not block.

### SEC-M0-04 - node-semver ReDoS via bullmq (Info in context; npm reports moderate)

- Confidence: Medium-High on reachability.
- Location: `workers/audio-worker/package-lock.json` - `semver@7.8.5` via `bullmq`.
- Description: ReDoS in semver range parsing (GHSA-rfgr-cjwv-66j6). The worker parses job payloads with hand-written validators; no attacker-controlled semver range is passed to semver in the worker's own code. Exploiting it would require bullmq to parse a hostile version/range string from queue data, which is not part of the current job flow.
- Evidence: `npm audit` in the worker -> 2 moderate; `semver` 7.8.5 confirmed in the lockfile on both `main` and head.
- Remediation: `npm audit fix` once bullmq allows a patched semver; re-audit on upgrade.

### SEC-M0-05 - Node engine mismatch (Info)

- `engines.node` is `>=20` in the API/worker manifests, but `@vitest/coverage-v8` transitives require Node >= 22. README already notes CI uses Node 22. Non-security; align `engines` with the tooling requirement.

### SEC-M0-06 - Local username path in docs (Info)

- `README.md:176` and one report mention `C:\Users\Lucas`. Not a secret; only the maintainer's local username. Redact if the repository becomes public and that matters.

### SEC-M0-07 - Recipient address logged in the SMTP fallback (Info)

- `mailer.ts:36-40` logs `to` and `subject` at warn whenever SMTP is unconfigured - in production too. No token or body is logged (requirement satisfied). PII (email address) reaches operator logs; the fallback also means mail cannot be delivered in production, which is a misconfiguration signal by design.

### SEC-M0-08 - Refresh cookie lifetime hardcoded (Info)

- `setRefreshCookie` uses `maxAge: 30 * 24 * 3600 * 1000` while JWT and DB expiry use `env.REFRESH_TOKEN_TTL_DAYS` (default 30). If configured differently the cookie and token lifetimes diverge (UX/availability only; expired/invalid tokens are rejected with 401). Cookie flags are correct: `httpOnly`, `sameSite: lax`, `secure` in production, `path=/api/auth`; `SameSite=Lax` blocks cross-site POSTs, so the cookie-based refresh is not CSRF-exposed.

## 6. Area verification detail

### 6.1 Auth / session
- `auth.routes.ts`: `any` replaced with Express `Request`/`Response`; behavior preserved. Login still sets the httpOnly refresh cookie and strips `refreshToken` from the JSON body; `requiresTwoFactor` returns without a cookie (route tests assert `Set-Cookie` contains `HttpOnly` and `SameSite=Lax`, and no cookie for 2FA).
- `mailer.ts`: production logs only `to`/`subject`; the token-bearing body is logged only when `NODE_ENV === "development"` AND level `debug` (`LOG_LEVEL` defaults to `info`). Strict improvement over base, which logged the body unconditionally (see SEC-M0-01 for the missing test).
- `logger.ts`: redaction includes `authorization`, `cookie`, `referer`, `x-api-key`, `x-auth-token`, `proxy-authorization`, `set-cookie`, `req.body`, password/token/secret/apiKey/refreshToken/accessToken at multiple depths; the `err` serializer whitelists only `type/message/stack/status/statusCode/code`, so malformed-JSON `err.body` cannot leak.
- Refresh rotation and family revocation on reuse, logout revocation, reset-token single use and session revocation after password reset were executed against real Postgres (4/4 integration tests passed).

### 6.2 Data
- `migrate.ts`: the only functional change is stripping a UTF-8 BOM before executing SQL (`replace(/^\uFEFF/, "")`); no migration file was modified in M0, so no destructive migration change.
- Integration harness: creates `svs_it_<timestamp>_<random>`, applies all migrations (001-008 verified applied during my run), drops it with bounded retries and no `FORCE`, and never uses the development database. `TEST_DATABASE_URL` defaults to a maintenance connection; the suite is skipped when absent. It mutates `process.env.DATABASE_URL` only inside its own Vitest worker (isolation on by default).

### 6.3 Web client (workspace split)
- Behavior-preservation: the teardown sequence at `onBeforeUnmount` is unchanged - cancel recording, bump `requestVersion`, abort controller, disconnect timeline observer, clear persistence timer, revoke all object URLs, dispose playback/pitch shift/metronome.
- Signed media URLs: the API issues them; the client fetches storage with `credentials: "omit"` (`useWorkspaceMedia.ts:20`, `audio-media.ts:109`, `separation.ts:218`) so API cookies are never sent to S3/MinIO.
- Object URL lifecycle: tracked per track in a Map, replaced safely (`releaseObjectUrl` before set), revoked on replace, delete, reload and unmount; a URL created after abort is revoked immediately (`useWorkspaceMedia.ts:83-90`).
- Abort/version guards: `stillCurrent()` checks both signal and request version before any state write; concurrency is bounded to 2 workers.
- Recording upload: blobs go to the presigned storage URL (no API credentials attached; fetch default is same-origin), then completion and optional waveform registration use authenticated API calls.
- DOM/aria: no `v-html`/`innerHTML`/`insertAdjacentHTML` anywhere in `apps/web/src`; interactive elements carry `aria-label`/`aria-pressed`/`role`/`aria-live`; error text is interpolated.
- Token storage: access token stays in a module variable; `localStorage` holds only `gridUnit` and `snap` UI preferences.
- Web suite: 25 files, 195/195 tests passed; production build passed.

### 6.4 Dependencies
- zod: `^3.24.2` -> `^4.6.7`, installed 4.6.7. Schemas migrated (`z.string().uuid()` -> `z.uuid()`, `z.record(z.unknown())` -> `z.record(z.string(), z.unknown())`); typecheck and the full API suite pass. GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized arrays) is fixed at >= 4.6.6.
- `@vitest/coverage-v8@5.1.2` (dev-only, MIT) and transitives (`@bcoe/v8-coverage`, `@vitest/istanbul-lib-coverage/report`, `ast-v8-to-istanbul`, `magicast`, `tinyrainbow`) are all MIT, resolved from `registry.npmjs.org` and integrity-pinned. Coverage run passes (82.38% statements).
- Root tooling (`eslint@10.17.0`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-vue`, `vue-eslint-parser`, `globals`, `prettier`): all MIT, integrity-pinned, `npm audit` -> 0 vulnerabilities, no install scripts. `npm run lint` and `npm run format:check` pass at head.
- Install scripts: root none; web only `fsevents` (macOS optional); api/worker `esbuild`, `fsevents`, `msgpackr-extract` - all pre-existing dependencies, none introduced by M0.
- Lockfile integrity: every `resolved` entry carries an `integrity` hash; root lockfile 105/105; tarball hosts are exclusively `registry.npmjs.org`.

### 6.5 Infrastructure / secrets
- CI (`ci.yml`): least-privilege `permissions: contents: read` (no job overrides), `pull_request` (not `pull_request_target`), no `${{ secrets.* }}` anywhere, no event-controlled interpolation in `run:` steps, per-job timeouts (15-45 min), `concurrency` with cancel-in-progress, `npm audit --audit-level=high` matrix over all four manifests, Postgres 16 service for integration tests, Docker builds for worker and processor. The JWT/TOTP/DB values in `env` are obvious CI-only placeholders. Strict improvement over base (no permissions block, no timeouts). Residual: mutable action tags (SEC-M0-02).
- Secrets: no `.env` is tracked (`git check-ignore` confirms `apps/api/.env` and `apps/web/.env` are ignored); only `.env.example` templates are versioned. The M0 diff secret scan (private keys, AWS/GitHub/Slack/OpenAI patterns, JWTs) found only test fixtures (`Password123!`, `test-access-secret-long-enough`, `SUPER-SECRET`).
- Root `package.json` is `private`, dev-only, no lifecycle scripts.

### 6.6 Repository content
- No audio sample or binary media is tracked (`git ls-files` has no wav/mp3/flac/m4a/aac/ogg/webm/zip). RavenSamples is referenced only in documentation, explicitly as NOT committed or bundled (license pending); the click is synthesized.
- `security/reports/` (untracked, to be versioned): 23 markdown files checked for private keys, AWS/GitHub/Slack/OpenAI key patterns, JWTs, email addresses with real TLDs, IP addresses and credential-bearing URLs - none found. Only mention of a personal identifier is `C:\Users\Lucas` (SEC-M0-06). It is safe to commit.

## 7. Coverage checklist

| Check | Status |
|-------|--------|
| Threat model of delta / STRIDE | Done (section 2) |
| Auth routes typing refactor | Reviewed; behavior-preserving |
| Mailer production token logging | Verified safe; regression test missing (SEC-M0-01) |
| Refresh/reset flows | Reviewed + executed against real Postgres |
| Migration BOM fix / teardown / no dev DB / no destructive change | Verified by execution |
| Client split behavior (object URLs, credentials omit, abort guards, recording, DOM/aria) | Reviewed; web suite + build green |
| Dependencies (zod, coverage, root tooling, advisories, licenses, integrity, install scripts) | Done |
| CI permissions/events/pinning/secrets | Done (SEC-M0-02 residual) |
| Secrets in repo / env hygiene | Done |
| RavenSamples samples committed/bundled | Confirmed none |
| `security/reports/` safe to version | Confirmed; Info SEC-M0-06 only |

Unexplained gaps: none for the areas above. Not performed (no capability in this environment): specialist subagent delegation, browser-based dynamic testing (real AudioWorklet/pointer interaction), a real SMTP send, and a remote `gh` verification of the PR head.

## 8. Tools and versions

Node v22.17.0, npm 10.9.2, vitest 5.1.2, zod 4.6.7, PostgreSQL 16 (local docker container, disposable database), git 2.x, ESLint 10.17.0, Prettier 3.10.3. Commands: `npm audit` (root, api, web, worker), `npm run typecheck`, `npm test`, `npm run test:coverage`, `npm run lint`, `npm run format:check`, `npm run build` (web), `TEST_DATABASE_URL=... npx vitest run src/modules/auth/auth.integration.test.ts`.

## 9. Remediation plan

| Priority | Finding | Action | Owner |
|----------|---------|--------|-------|
| Follow-up | SEC-M0-01 | Add a mailer fallback unit test (production: no token/body; development: debug only) | Tech Lead / QA |
| Hardening | SEC-M0-02 | Pin actions to commit SHAs | DevOps |
| Track | SEC-M0-03 | Upgrade `vue-tsc`/`@vue/test-utils` when patched releases land | DevOps |
| Track | SEC-M0-04 | `npm audit fix` in the worker once bullmq permits | DevOps |
| Trivial | SEC-M0-05 | Align `engines.node` with coverage tooling (>= 22) | DevOps |
| Optional | SEC-M0-06 | Redact local username paths if needed | Documentation |

No Critical or High finding exists, so no pentest-verifier retest is required before merge. If the SEC-M0-02 fix is applied, a quick re-read of the workflow suffices; if the mailer test is added, it should be executed as a regression test.

## 10. Gate decision

**PASS** - no unresolved Critical, High or Medium finding in the M0 delta. The two Low findings are follow-up/hardening items; the six Info items are accepted or tracked. The previously open moderate npm advisories are pre-existing on `main`, dev-only or not attacker-reachable, and CI enforces `--audit-level=high`. CI must still be green on the final PR before the QA gate merges; the Security Lead does not merge.

## 11. Pending items

- Final CI run on the PR to `main` (authoritative green check, including the API job that was red in SEC-95-02).
- SEC-M0-01 regression test (optional follow-up).
- SEC-M0-02 SHA pinning (optional hardening).
- Maintainer decision on versioning `security/reports/` (checked safe) and on the stale untracked `DELIVERY_REPORT.md` (no secrets found; not part of this audit's deliverable).
