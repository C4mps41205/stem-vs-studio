# Security Review - Issue #63 System Logs Viewer

- **Date:** 2026-12-18
- **Reviewer:** Security Lead
- **Scope:** system logs viewer feature (issue #63) - full uncommitted change set
- **Branch / worktree:** `feature/issue-63-system-logs-viewer` @ `C:\Users\Lucas\Documents\stem-vs-studio-wt-issue63-logs` (base commit `03cb62b`), tracked diff plus untracked files
- **Gate:** **CONDITIONAL** - no Critical/High findings; two Medium findings need a fix or written acceptance before the viewer is enabled outside local development.

> Environment note: no subagents (appsec/auth/dependency/infra/data/web-client/pentest) were available in this session, and writes are restricted to `security/reports/`, so no dynamic probe scripts could be created. This is a consolidated single-reviewer audit: static source analysis plus the project's own test suites as dynamic evidence. Dynamic pentest verification of the redaction/bypass cases is the main thing lost; it is listed under Pending Items.

---

## 1. Scope and Method

Reviewed in the worktree (all reads):

- API: `apps/api/src/lib/logger.ts`, `lib/sanitize.ts`, `modules/system/logs.store.ts`, `modules/system/system.routes.ts`, `app.ts`, `config.ts`, `lib/http.ts`, `modules/auth/auth.routes.ts`, `middleware/auth.ts`
- Web: `apps/web/src/services/logger.ts`, `services/logs.ts`, `services/api.ts`, `views/LogsView.vue`, `main.ts`, `router.ts`, nav/layout changes
- Tests added/modified on both sides, `apps/api/README.md`, `apps/web/README.md`, `.env.example` files, both `package.json`/`package-lock.json` diffs
- Installed third-party sources where the security property depends on them: pino 10.4.0, @pinojs/redact 0.4.0, pino-http 11.0.0, pino-std-serializers 7.1.0, body-parser 1.20.9, http-errors

Executed: `npm test` (API and web), `npm run typecheck` (API), `npm audit` and `npm audit --omit=dev` (both apps), `git diff/status`, dependency tree inspection.

Not executed: live API with Postgres/Redis, browser session, fuzzing, redaction probes. No disposable runtime was available and no probe files can be written in this environment.

## 2. Threat Model Summary

| Element | Content |
| --- | --- |
| Assets | Access/refresh/reset/verify tokens and passwords; user PII (email, IP address, user agent); per-tenant request metadata (project/file ids, URLs, browser error stacks); integrity of the diagnostic log stream; availability of the API |
| Actors | Anonymous internet client; authenticated user (any tenant); authenticated user acting maliciously; malicious client log payload; compromised npm dependency |
| Trust boundaries | Browser -> API (`Authorization: Bearer`, JSON bodies); API process -> stdout/ops; shared ring buffer -> every authenticated viewer; npm registry -> build; web page URL -> API `referer` header |
| Entry points | `GET /api/system/logs`, `POST /api/system/logs/client`, pino-http on every route, global Express error handler, web `window.onerror`/`unhandledrejection`/Vue `errorHandler`/API failure observer |
| STRIDE highlights | **I**nfo disclosure: cross-user logs, secrets in headers/URLs/error objects, PII. **T**ampering: buffer flooding/forged web entries. **D**oS: buffer and payload caps. **S**poofing: forged client entries (source forced to `web`). **E**levation: no role distinction - any authenticated user is an admin of the viewer. **R**epudiation: log endpoints are excluded from access logs. |

## 3. Coverage Checklist

| Area | Check | Result |
| --- | --- | --- |
| Authentication on both endpoints | `requireAuth` mounted before routes (`system.routes.ts:47`), tests cover 401 | PASS |
| Authorization / tenant isolation | Every authenticated user reads the whole shared buffer; no role/allowlist | **FAIL - SEC-63-01** |
| Viewer env gating | Code, config schema and unit tests (production default off, explicit on/off) | PASS, with **SEC-63-05** |
| Header redaction | `REDACT_PATHS` + unit test on real pino path; full header set from pino-http serializer | PARTIAL - **SEC-63-03** |
| Body / error-object redaction | Error serializer copies enumerable props (`err.body` from body-parser) | **FAIL - SEC-63-02** |
| Context sanitizer | Unit tests (secret keys any depth, caps, circular, size) | PASS; denylist gaps noted (I-02) |
| Client payload | Source + tests: method/path/status, stacks only; no bodies/headers/tokens | PASS |
| XSS / rendering | No `v-html`; Vue text interpolation for message and JSON context | PASS |
| DoS bounds | Ring buffer 500, message 2000, context 8 KB, 20 entries/request, 60/min, timestamp clamp | PASS, with **SEC-63-04** |
| Supply chain | `npm audit`, lockfile registry/integrity/license review | PASS for new deps (see section 7) |
| Secrets in the diff | Reviewed full diff; only placeholders/fake test values | PASS |

## 4. Findings Summary

| ID | Title | Severity | CVSS | CWE | CVE/GHSA | Location | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SEC-63-01 | Cross-user log visibility: any authenticated user can read all users' logs when the viewer is enabled | Medium | 4.3 `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N` | CWE-862, CWE-200 | - | `system.routes.ts:47,63-99`; `logs.store.ts:110` | Open - Confirmed (source) |
| SEC-63-02 | Malformed JSON bodies (`err.body`) and other sensitive error properties are logged in clear text to stdout and the viewer buffer | Medium | 4.3 `CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N` | CWE-532 | - | `app.ts:53-56`; `auth.routes.ts:45-49`; `http.ts:36`; `logger.ts:15-40` | Open - Confirmed (source) |
| SEC-63-03 | Request `referer`/query strings and non-listed headers are logged unredacted; reset/verify tokens are carried in the web URL | Low | 2.6 `CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:L/I:N/A:N` | CWE-532 | - | `logger.ts:15-40`; `ResetPasswordView.vue:12`; `VerifyEmailView.vue:15`; `mailer.ts:50,60` | Open - Confirmed (source) |
| SEC-63-04 | Any authenticated user can flood the shared buffer and evict genuine entries; flooding is not access-logged | Low | 3.1 `CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:L/A:N` | CWE-117, CWE-400 | - | `system.routes.ts:13-18,77-99`; `logs.store.ts:26,74-83`; `logger.ts:108-111` | Open - Confirmed (source + tests) |
| SEC-63-05 | Viewer gating fails open when `NODE_ENV` is unset (defaults to `development`) | Low | 3.1 `CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:L/I:N/A:N` | CWE-1188 | - | `config.ts:5,59-62`; `.env.example:43` | Open - Confirmed (source + tests) |

Info-level observations (I-01..I-05) are in section 6. No finding has a CVE: `-` means no CVE applies to first-party code.

## 5. Detailed Findings

### SEC-63-01 - Cross-user log visibility (Medium)

- **Severity:** Medium - `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N` (4.3)
- **Confidence:** High
- **CWE:** CWE-862 (Missing Authorization), CWE-200 (Exposure of Sensitive Information)
- **CVE/GHSA:** none
- **Location:** `apps/api/src/modules/system/system.routes.ts:47` (only `requireAuth`), `:63-75` (`GET` returns `logStore.query(query)`), `:77-99` (`POST` accepts entries); `apps/api/src/modules/system/logs.store.ts:110-111` (single shared `logStore`); `apps/api/src/middleware/auth.ts:6-20`; `docs/data-model.md:6-13` (users table has no role); `apps/api/README.md:23-25` (only "Requires authentication")
- **Description:** Both endpoints are authenticated but not authorized beyond that. The ring buffer is one process-wide array with no owner field on `LogEntry` (`logs.store.ts:6-14`), so every authenticated user sees every other user's API request records and browser log submissions. The only mitigation is the environment gate, which is off by default in production but grants full visibility once enabled. No role or allowlist concept exists in the codebase, and the "trusted deployment" assumption is not documented anywhere in the repository (verified by searching all Markdown).
- **Evidence:** `requireAuth` only verifies the JWT and sets `req.user` (`middleware/auth.ts:13-16`); `system.routes.ts` never reads `req.user`; `logStore` is a module singleton; `LogEntry` has no user/tenant field; `system.routes.test.ts:133-141` shows any authenticated caller receives entries seeded by another context.
- **Impact:** When the viewer is enabled, any registered account can read other tenants' request URLs (project/file ids), IP addresses, user agents, browser error stacks and any sensitive values that reach logs (see SEC-63-02). Combined with SEC-63-02 this could expose credentials. Privacy/tenant-metadata disclosure; no write access to other users' data.
- **Reproduction:** Enable the viewer (`NODE_ENV=development` or `LOGS_VIEWER_ENABLED=true`), sign in as user A, call any API endpoint; sign in as user B, open `/logs` or `GET /api/system/logs` with B's token and read A's entries.
- **Remediation:** Before enabling outside local development, either (a) restrict the viewer to an allowlist/admin (e.g. `LOGS_VIEWER_USER_IDS` checked in a middleware, or a role), or (b) obtain written acceptance that every authenticated user may read all logs, and document that assumption in `apps/api/README.md`. Keep the production default off in the meantime.
- **References:** OWASP API1:2023 (BOLA / object-level authorization), OWASP A01:2021.

### SEC-63-02 - Sensitive error properties (raw request bodies) logged in clear text (Medium)

- **Severity:** Medium - `CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N` (4.3)
- **Confidence:** High (source chain verified; not exercised at runtime in this environment)
- **CWE:** CWE-532 (Insertion of Sensitive Information into Log File)
- **CVE/GHSA:** none
- **Location:** `apps/api/src/app.ts:53-56` (`logger.error({ err }, "unhandled error")`), `apps/api/src/modules/auth/auth.routes.ts:45-49`, `apps/api/src/lib/http.ts:36`; redaction list `apps/api/src/lib/logger.ts:15-40` (no `err.body` / generic body path)
- **Description:** Express error objects are logged whole. pino's default `err` serializer copies every enumerable property of the error into the record (`node_modules/pino-std-serializers/lib/err.js:34-40`). body-parser attaches the complete raw request body to JSON parse errors: `next(createError(400, err, { body: str, type: "entity.parse.failed" }))` (`node_modules/body-parser/lib/read.js:148-152`, http-errors assigns props as enumerable own properties). `err.body` is a plain string, so none of the configured redaction paths (`password`, `*.password`, `token`, ...) match it. The record is written to stdout and mirrored into the viewer buffer, where `sanitizeContext` keeps the `body` key (not secret-looking) truncated to 2000 chars (`logs.store.ts:33-47`, `sanitize.ts:16-31`). The same mechanism exposes other sensitive error properties (e.g. Postgres `detail` values such as `Key (email)=(...)`, AWS SDK metadata).
- **Evidence:** Source chain above; `logger.test.ts:92-129` proves only the listed paths are redacted; `docs/auth-validation.md` notes tokens must never be printed, but no test covers error-object bodies.
- **Impact:** Passwords, new passwords, reset/verification tokens or refresh tokens contained in a malformed request body are written to operator logs and become readable by every authenticated user when the viewer is enabled. Requires the sender to produce invalid JSON (client bug, proxy truncation, or intentional malformed request).
- **Reproduction:** `POST /api/auth/login` with `Content-Type: application/json` and body `{"email":"a@b.c","password":"hunter2",}` (trailing comma). The global handler returns 500 and logs `err.body` containing the password; `GET /api/system/logs` then shows it.
- **Remediation:** Log a minimal, capped error shape (`name`, `message`, `stack`) instead of the raw error, or add a custom `err` serializer that drops `body`/`raw` and other enumerables; never log request bodies. Add a regression test using a body-parser error. Optionally return `err.status` (400) instead of always 500 in the global handler.
- **References:** OWASP A09:2021 (Security Logging and Monitoring Failures), CWE-532.

### SEC-63-03 - Unredacted `referer`/query strings and non-listed headers (Low)

- **Severity:** Low - `CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:L/I:N/A:N` (2.6)
- **Confidence:** Medium (leak path verified in source; exploitability depends on deployment origin layout and browser referrer policy)
- **CWE:** CWE-532
- **CVE/GHSA:** none
- **Location:** `apps/api/src/lib/logger.ts:15-40` (redacts only authorization, cookie, x-api-key, x-auth-token, proxy-authorization, set-cookie); pino-http request serializer logs `req.url`, `req.query`, `req.params` and all headers (`node_modules/pino-std-serializers/lib/req.js`); tokens are carried in web URLs at `apps/web/src/views/ResetPasswordView.vue:12`, `apps/web/src/views/VerifyEmailView.vue:15`, generated at `apps/api/src/lib/mailer.ts:50,60`; `apps/web/index.html` sets no Referrer-Policy.
- **Description:** The redaction list covers the credentials this app uses today (Bearer header, cookies) but not the `referer` header or URL query values. Email verification and password reset links place one-time tokens in the web URL query. On a same-origin deployment (SPA and API behind one origin), requests made from those pages send the full URL as `Referer`, which pino-http logs verbatim to stdout and the viewer. Custom auth headers other than the six listed ones (e.g. `x-session-token`, `x-csrf-token`) would also be logged, as would IP addresses (`req.remoteAddress`) and user agents.
- **Evidence:** `REDACT_PATHS` contains no `referer`/URL/query path; the serializer includes headers/url/query/remoteAddress; the web app reads tokens from `route.query`.
- **Impact:** One-time reset/verification token disclosure to log readers (and IP/user-agent PII in shared logs). Tokens are single-use and expire (reset 60 min, verification 24 h), which limits the window.
- **Reproduction:** Same-origin deployment; open `/reset-password?token=<token>`; submit (or trigger any API call on that page); inspect the logged `req.headers.referer`.
- **Remediation:** Add `req.headers.referer` (and `req.url` query handling) to redaction, or install a custom `req` serializer that logs the path only; set `Referrer-Policy: no-referrer` on the web app; preferably stop putting tokens in URLs (fragment or POST). Consider redacting `x-forwarded-for`/IP if PII must not be retained.
- **References:** OWASP A09:2021.

### SEC-63-04 - Shared buffer flooding/eviction by any authenticated user (Low)

- **Severity:** Low - `CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:L/A:N` (3.1)
- **Confidence:** High
- **CWE:** CWE-117 (Improper Output Neutralization for Logs), CWE-400
- **CVE/GHSA:** none
- **Location:** `apps/api/src/modules/system/system.routes.ts:13-18` (60 req/min), `:77-99`; `apps/api/src/modules/system/logs.store.ts:26` (500 entries), `:74-83` (oldest evicted first); `apps/api/src/lib/logger.ts:108-111` (logs endpoints excluded from access logs)
- **Description:** An authenticated user can submit 20 entries per request, up to 60 requests/min (1200 entries/min), while the buffer holds 500. Sustained flooding evicts every genuine API/web entry within about 25 seconds and lets the attacker control most of what other users see. `source` is forced to `web` and ids/timestamps are server-generated, so entries are attributable as web entries, but forged messages/contexts are still shown. Because `/api/system/logs*` is excluded from pino-http logging, the flooding requests themselves leave no access-log trace.
- **Impact:** Tampering with a diagnostic surface, hiding real errors, misleading operators; no impact on application data.
- **Reproduction:** Loop `POST /api/system/logs/client` with a valid token and 20 `info` entries; observe real entries disappearing from `GET /api/system/logs`.
- **Remediation:** Per-user quotas or a separate, smaller web-log ring; rate-limit by user id rather than IP; keep a counter/audit record for ingest volume. Acknowledge in documentation that this is a diagnostic stream, not an audit log.
- **References:** OWASP A09:2021.

### SEC-63-05 - Viewer gating fails open when `NODE_ENV` is unset (Low)

- **Severity:** Low - `CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:L/I:N/A:N` (3.1)
- **Confidence:** High
- **CWE:** CWE-1188 (Insecure Default Initialization of Resource)
- **CVE/GHSA:** none
- **Location:** `apps/api/src/config.ts:5` (`NODE_ENV` defaults to `development`), `:59-62` (`isLogsViewerEnabled` returns true unless `NODE_ENV === "production"`); `.env.example:43`
- **Description:** The "disabled in production" guarantee depends on `NODE_ENV` actually being `production`. If a deployment forgets it (there is no API Dockerfile or deployment manifest in the repo to set it), the API runs as `development` and the viewer is enabled by default, exposing all logs to every authenticated user (SEC-63-01). Parsing of `LOGS_VIEWER_ENABLED` is strict (`z.enum(["true","false"])`), so invalid values fail startup rather than silently enabling - good; the weakness is the implicit default.
- **Evidence:** `system.routes.test.ts:92-99` covers production-unset, but no test covers unset `NODE_ENV`; config default is `development`.
- **Remediation:** Make the viewer explicit opt-in (`LOGS_VIEWER_ENABLED === "true"`) or at least enable only for `development`/`test`; document the deployment requirement. Do not rely on `NODE_ENV` alone.

## 6. Info-Level Observations

- **I-01 - PII in shared logs.** pino-http logs `remoteAddress`, `remotePort`, `user-agent` and full URLs; these are personal data mirrored to the shared buffer. Consider redacting IPs or documenting retention/access.
- **I-02 - Denylist sanitizer gaps.** `isSecretKey` (`sanitize.ts:16-31`) matches `password/passwd/secret/token/authorization/cookie/apikey/credential/privatekey` only; keys such as `session`, `otp`, `jwt`, `csrf`, `pin`, `key` and secrets embedded in `message`/`stack` strings pass through. Context/message are capped and depth-limited (`MAX_CONTEXT_DEPTH=5`), which is good. Denylists age badly; an allowlist of context keys from the web client would be stronger.
- **I-03 - Log content is attacker-influenceable but rendered safely.** Client entries and URL-derived text can contain control/ANSI sequences or forged multi-line text. The UI uses Vue text interpolation only (no `v-html`; `LogsView.vue:328-335`), so no XSS was found. Terminal escape injection into stdout remains a display risk for operators.
- **I-04 - Rate limiting keys on IP.** `express-rate-limit` defaults to `req.ip`; with no `trust proxy` configuration, a reverse-proxied deployment puts all users in one 60/min bucket (self-DoS / shared limit). Configure `trust proxy` and key by user for the ingest route.
- **I-05 - Read endpoint is not rate-limited.** `GET /api/system/logs` has no limiter; the default 3 s polling returns up to 200 entries (~1.6 MB worst case). Bounded and authenticated, but polling cost could be limited too.

## 7. Dependencies

| Package | Version | License | Source | Audit |
| --- | --- | --- | --- | --- |
| pino | 10.4.0 | MIT | registry.npmjs.org, integrity hash | no advisory |
| pino-http | 11.0.0 | MIT | registry.npmjs.org, integrity hash | no advisory |
| loglevel | 1.9.2 | MIT | registry.npmjs.org, integrity hash | no advisory |
| transitive (pino stack: @pinojs/redact, sonic-boom, thread-stream, pino-std-serializers, ...) | locked | MIT (get-caller-file: ISC) | registry.npmjs.org | no advisory |

- `npm audit` (API, including `--omit=dev`): only the **pre-existing** High advisory on `zod` 3.25.76 - `GHSA-mrhx-c7xc-m3w5` / `CVE-2023-54404` (memory exhaustion validating unbounded arrays). It predates this PR, 3.x has no fix, and the new endpoint bounds `entries` at 20 with a 1 MB body limit, so this PR does not materially increase exposure. Recommend a separate zod 4 upgrade task.
- `npm audit` (web): 7 moderate advisories, all in dev tooling (`@vue/test-utils` -> `js-beautify` -> `glob`/`editorconfig` -> `minimatch`, `vue-tsc`). Not shipped to users; out of scope.
- **Verdict: ACCEPT.** All new packages are permissively licensed, from the official registry with integrity hashes, and have no known advisories. `package.json` uses caret ranges but CI installs from the lockfile (`npm ci`).

## 8. Tests and Tooling Evidence

- `apps/api`: `npm test` -> **11 files, 102 tests passed** (includes redaction of authorization/cookie/x-api-key/x-auth-token/proxy-authorization and nested `refreshToken`; 404 gating in production; timestamp clamping; payload caps; ring-buffer eviction). `npm run typecheck` -> clean.
- `apps/web`: `npm test` -> **18 files, 88 tests passed** (logger batching, user-switch buffer clearing, metadata-only API failures, no shipping while signed out, view rendering/polling/disabled state).
- Versions: Node v22.17.0, npm 10.9.2, vitest 5.1.2, pino 10.4.0, pino-http 11.0.0, @pinojs/redact 0.4.0, loglevel 1.9.2, zod 3.25.76.
- Source inspection of pino's write path confirms redaction happens in `asJson` before the multistream fan-out (`pino/lib/proto.js:157-165,233-236`), so stdout and the viewer buffer receive identical redacted records - the buffer-based redaction tests also validate the stdout path.

## 9. Remediation Plan

| Priority | Action | Finding |
| --- | --- | --- |
| P1 (before enabling viewer in any shared env) | Stop logging raw error objects; log `name/message/stack` only (capped), never bodies. Add a body-parser regression test | SEC-63-02 |
| P1 (before production enablement) | Obtain written acceptance of cross-user visibility or add an allowlist/admin restriction; document the assumption | SEC-63-01 |
| P2 | Redact `referer`/URL query or log path-only; set `Referrer-Policy: no-referrer`; avoid tokens in URLs | SEC-63-03 |
| P2 | Make the viewer explicit opt-in instead of `NODE_ENV`-derived; document deployment requirement | SEC-63-05 |
| P3 | Per-user ingest quotas; key rate limit by user; count ingest volume | SEC-63-04 |
| P3 | Tighten sanitizer (allowlist or more patterns); redact IPs if required; configure `trust proxy` | I-01/I-02/I-04 |
| Separate task | Upgrade zod to >= 4.6.6 (breaking) to clear CVE-2023-54404 | Dependency |

Each fix must be retested by the pentest verifier before a finding is closed.

## 10. Gate Decision

**CONDITIONAL.**

- No Critical or High finding was identified, so the PR is not blocked.
- Two Medium findings (SEC-63-01, SEC-63-02) require a fix or written acceptance before the viewer is enabled outside local development; the viewer's production default (disabled) means the residual risk is gated on explicit enablement.
- The env-gating mitigation is reasonable but not sufficient on its own to call the access-control question PASS: it is a deployment switch, not an authorization control, and the trusted-deployment assumption is currently undocumented.

## 11. Pending Items / Limitations

- Dynamic verification of the redaction bypasses (SEC-63-02/03) was not performed - no probe scripts could be written and no disposable runtime with Postgres/Redis was available. Findings are source-confirmed, not runtime-confirmed.
- No independent specialist subagents or pentest verifier were available in this session.
- Pre-existing zod advisory tracked separately.
- Re-run this gate after fixes; the gate comment for the PR is provided in the review response.

---

## 12. Retest (2026-12-18, after fixes)

**Updated gate: PASS** - supersedes section 10. No Critical/High; the two Medium findings are resolved or reduced to documented residual risk.

**Verification performed independently in the worktree** (no fix taken on trust):

- `apps/api`: `npm test` -> 11 files, **117 tests passed**; `npm run typecheck` -> clean.
- `apps/web`: `npm test` -> 18 files, **90 tests passed**; `npm run build` (vue-tsc + vite) -> success.
- Every changed source and test file below was re-read.

### Status per finding

| ID | Original | Status | Evidence (file:line) |
| --- | --- | --- | --- |
| SEC-63-02 | Medium | **RESOLVED** | Whitelist serializer `serializeError` keeps only `type/message/stack/status/statusCode/code` (`logger.ts:45-62`), installed on the base logger (`logger.ts:154-161`) and on pino-http (`app.ts:23-33`); `req.body` is also redacted (`logger.ts:23-24`) and dropped by the req serializer (`logger.ts:69-79`). Integration test `system.routes.test.ts:342-358` sends malformed JSON containing a fake reset token, asserts it never reaches the buffer and that `context.err` has no `body`; the test run itself printed the mirrored record with only `type/message/stack/status/statusCode`. Unit tests `logger.test.ts:150-187,216-235`. |
| SEC-63-03 | Low | **RESOLVED** | `req.headers.referer` redacted (`logger.ts:18`); request URLs logged path-only (`logger.ts:69-79`); tests `logger.test.ts:94-136` (referer and URL secret), `:189-214` (query/params/body dropped), `:237-246`. Residual: headers outside the listed set plus IP/user-agent are still logged (I-01/I-04 remain Info). |
| SEC-63-05 | Low | **RESOLVED** | `isLogsViewerEnabled` is now `LOGS_VIEWER_ENABLED === "true"` with no `NODE_ENV` inference (`config.ts:56-63`); tests assert 404 when unset for development/test/production (`system.routes.test.ts:99-106`); `.env.example` sets `true` for local dev with a production warning. |
| SEC-63-04 | Low | **RESIDUAL (Low, accepted)** | Limiter keyed per authenticated user with IPv6-safe IP fallback, 30/min, still after `requireAuth` (`system.routes.ts:13-24,53,93`). One user can still submit 600 entries/min against a 500-entry buffer, so sustained flooding can still evict genuine entries, but the rate is bounded and attributable. No automated test exercises the keying/429 path. |
| SEC-63-01 | Medium | **RESIDUAL (mitigated, not eliminated)** | Optional case-insensitive allowlist (`config.ts:65-74`, `system.routes.ts:59-63,82-85,99-102`) returns 403 to non-listed users on both endpoints (`system.routes.test.ts:144-172`); the API README now documents production guidance and the trusted-deployment assumption. With `LOGS_VIEWER_ALLOWED_EMAILS` unset the default is still "any authenticated user", so exposure depends on operator configuration. |

### Sanitizer denylist

`session`, `otp`, `jwt`, `csrf` were added (`sanitize.ts:16-30`) and are tested (`sanitize.test.ts:53-68`). `pin` is intentionally not matched (test `:66-68` documents the accepted behavior, avoiding false positives on words containing "pin"). Values under non-matching keys and secrets embedded in message/stack strings remain possible (I-02 residual, Info).

### Residual follow-ups (non-blocking)

1. Fail closed for the allowlist: if the viewer is enabled in production and no allowlist is configured, refuse to serve (or require an explicit allow-all flag). Otherwise a deployment that enables the viewer without the allowlist re-exposes all logs to every authenticated user.
2. Per-user ingest quotas or a separate web-log buffer to fully close buffer eviction (SEC-63-04); add a limiter test.
3. IP address and user-agent are still logged and shared (PII): decide redaction or retention policy.
4. Pre-existing zod advisory `GHSA-mrhx-c7xc-m3w5` / CVE-2023-54404: separate upgrade task.
5. Out-of-scope observation: the pre-existing SMTP fallback (`mailer.ts:32-36`) prints the full mail text, including reset/verify links with tokens, to stdout when SMTP is unconfigured. It does not reach the viewer buffer (console.log, not pino) and is not part of this PR, but it belongs on the secrets-in-logs backlog.

### Retest limitations

- No dynamic pentest beyond the test suites was possible (writes remain restricted to `security/reports`); the malformed-body leak is now covered by an automated integration test, which is acceptable evidence.
- No subagents were available; single-reviewer retest.
