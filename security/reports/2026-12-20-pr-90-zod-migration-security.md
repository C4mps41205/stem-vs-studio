# Security Gate Report - PR #90 (zod 4.6.7 migration)

- Date: 2026-12-20
- Task: M0-4 / issue #80
- PR: #90 `fix(api): migrate zod to 4.6.7 for GHSA-mrhx-c7xc-m3w5`
- Repository: C4mps41205/stem-vs-studio
- Base: `m0/cleanup-foundation` | Head: `31cf7e2` (`fix/issue-80-zod-4-migration`)
- Gate owner: Security Lead (security team)
- Gate decision: **PASS**

## 1. Scope

Security review of a dependency-only change in `apps/api`:

- `zod` `^3.24.2` (lock-resolved `3.25.76`) -> `^4.6.7` (`4.6.7`), license MIT.
- Schema adjustments forced by the v4 upgrade: `z.record(z.unknown())` -> `z.record(z.string(), z.unknown())`, `z.string().uuid()` -> `z.uuid()` (3 schemas), test fixtures updated, one new test pinning UUID strictness.
- 9 files changed, +21/-14. No other packages, no new dependencies.

Out of scope: pre-existing moderate advisories in `apps/web` (glob/minimatch) and `apps/worker` (node-semver via bullmq). Neither app depends on zod, and neither has a high/critical advisory.

## 2. Threat model (summary)

Assets: user accounts and credentials/tokens, server-generated UUIDs used for tenant-scoped resources, uploaded audio/stems/exports, API availability, dependency supply chain.

Actors: anonymous client, authenticated user, malicious/compromised npm package or registry, compromised dependency.

Trust boundaries and entry points:
- HTTP client -> API request validation (Express routes parsing with zod: auth, projects, lyrics, recorded tracks, waveform, system logs).
- Process environment -> `config.ts` env schema.
- npm registry -> `package-lock.json` -> `node_modules` (supply chain).

STRIDE focus for this change:
- Tampering / Spoofing (supply chain): mitigated by lockfile integrity hash; verified against the registry.
- Denial of Service: the advisory is a memory-exhaustion issue in array validation; patched version removed.
- Information disclosure: v4 error messages could theoretically echo input; checked.
- Elevation of privilege / injection: stricter UUID validation reduces the set of malformed identifiers reaching DB queries.
- Business-logic weakening: schema changes reviewed for any validation loosened.

## 3. Specialists involved

Planned team: dependency-auditor, appsec-auditor, web-client-auditor, data-security-auditor, infra-secrets-auditor, pentest-verifier.

Actual: this execution environment exposes no subagent/Task tool, so the Security Lead performed the dependency, AppSec, data and secrets checks directly. No dynamic pentest was run (no running local/disposable environment was requested or available; not required for a dependency-only change). This limitation is recorded rather than simulated.

## 4. Findings

| ID | Title | Severity | CVSS | CWE | CVE/GHSA | Location | Status |
|----|-------|----------|------|-----|----------|----------|--------|
| SEC-90-00 | zod memory exhaustion in constrained-array validation | High (resolved) | 8.2 (CVSS v4, advisory) | CWE-770 | GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404 | apps/api/package.json | Fixed (4.6.7) |
| SEC-90-01 | `segments` array in lyrics schema has no length bound | Info | - | CWE-770 | - | apps/api/src/modules/projects/lyrics.schemas.ts:22 | Open (hardening) |
| SEC-90-02 | PR description cites CVSS 7.5; advisory lists 8.2 (CVSS v4) | Info | - | - | GHSA-mrhx-c7xc-m3w5 | PR #90 body | Open (doc accuracy) |
| SEC-90-03 | v4 makes UUID and datetime validation stricter | Info | - | - | - | lyrics/projects/recorded-tracks/system schemas | Accepted |

No Critical, High (unresolved) or Medium findings.

### SEC-90-00 - zod memory exhaustion (resolved)

- Evidence: GitHub Advisory GHSA-mrhx-c7xc-m3w5 (CVE-2023-54404) states affected `< 4.6.6`, patched `4.6.6`. Base lock resolved `3.25.76` (affected); head resolves `4.6.7` (patched). `npm audit --json` on head: `vulnerabilities: {}`, total 0.
- Reachability pre-patch (for calibration): the only unconstrained array schema is `segments` in `upsertLyricsSchema` (authenticated, `express.json({ limit: "1mb" })`). `waveformPeaksSchema.peaks` is `.max(2048)` and client log `entries` is `.max(20)`. Real-world impact was therefore bounded by auth and the 1 MB body limit, but the dependency is now patched regardless.
- Status: Fixed - no retest required beyond the clean audit and passing suite.

### SEC-90-01 - unconstrained lyrics `segments` array (hardening)

- Location: `apps/api/src/modules/projects/lyrics.schemas.ts:22`.
- Description: `segments: z.array(lyricsSegmentSchema).optional()` has no `.max()`. With the advisory patched this is no longer exploitable via the known issue, but an explicit bound is defense in depth.
- Impact: Low; request size is capped at 1 MB and the route is authenticated.
- Recommendation: add a reasonable `.max(...)` (e.g. a few thousand segments) in a follow-up. Not a gate blocker.

### SEC-90-02 - CVSS figure inconsistency

- The advisory page reports CVSS v4 8.2 (AV:N/AC:L/AT:P/PR:N/UI:N/VA:H). The PR body says 7.5 (likely CVSS v3.1 from NVD). Severity is High either way; only the documented number should be aligned.

### SEC-90-03 - stricter validation behavior (accepted)

- `z.uuid()` (v4) enforces RFC 9562 version/variant, so non-conforming UUID-like strings are rejected. All identifiers are generated as v4 (`gen_random_uuid()` in migrations, `crypto.randomUUID()` in services), so legitimate data is unaffected.
- `z.string().datetime({ offset: true })` is stricter (rejects `+0200` and out-of-range offsets); previously accepted query formats now return 400. Behavior change, not a weakness.
- `.email()`, `.url()`, `.datetime()` remain supported in 4.x (deprecated); a future cleanup can migrate to `z.email()`, `z.url()`, `z.iso.datetime()`.

## 5. Verification detail

- Advisory validity: fetched the GHSA page; affected `< 4.6.6`, patched `4.6.6`, CWE-770, High.
- Patched version: `4.6.7` installed and locked, i.e. above the patched floor.
- Lockfile integrity: `npm view zod@4.6.7 dist.integrity` returns `sha512-g8W2D2kU6a8untc053fX1uVBKzM7yqAxW/3zwk83+6RyF2+SKOuV+c0wBDhUwzV1PaGapmZH+rmcUzPf+3CGwg==`, identical to `package-lock.json:4578`. Tarball source: `https://registry.npmjs.org/zod/-/zod-4.6.7.tgz`.
- Supply chain: exactly one `node_modules/zod` entry (`npm ls zod` -> `zod@4.6.7`), zero transitive dependencies, MIT license, no install/postinstall scripts, no `hasInstallScript` in its lock entry. The lockfile diff touches only the root dependency spec and the zod entry.
- Only `apps/api` depends on zod (checked all app manifests/lockfiles).
- Schema regression review: the diff changes no schema in a loosening direction. `z.record(z.string(), z.unknown())` is semantically equivalent to v3 `z.record(z.unknown())` (object keys are strings). `z.uuid()` is equivalent to v4 `z.string().uuid()` (deprecated alias) - no remaining `.uuid()` call sites were left unmigrated. `context` values are still passed through `sanitizeContext` before storage.
- Error leakage: `handleRouteError` and `auth.routes.ts` return only `path` + `message`, never the input value. Inspecting zod's English locale (`node_modules/zod/src/v4/locales/en.ts`) confirms messages contain expected types, enum option lists and bounds - no input values are echoed. (A dynamic message probe could not be executed because the environment denies writing scripts outside `security/reports/`; this is a static assessment.)
- Tests: `npm run typecheck` PASS; `npx vitest run` -> 14 files / 166 tests PASS (matches the QA claim, includes the new UUID strictness test).
- Secrets: diff reviewed, none present.

## 6. Coverage checklist

| Check | Result |
|-------|--------|
| Advisory validity | Done |
| Reachability of vulnerable path | Done |
| Patched version | Done |
| Lockfile integrity | Done |
| Supply chain (single entry, no new deps, license, scripts) | Done |
| Schema regression (weakening / error leakage) | Done (error leakage static only) |
| Typecheck + unit tests | Done |
| npm audit | Done (0 in apps/api) |
| Secrets in diff | Done |
| Dynamic pentest | Not performed (no local environment; not applicable to a dependency bump) |
| Subagent delegation | Not available in this environment |

Unexplained gaps: none blocking. The dynamic error-message probe and subagent delegation could not run for environment reasons, as stated.

## 7. Tools and versions

- Node v22.17.0, npm 10.9.2, vitest 5.1.2, gh 2.108.0, zod 4.6.7 (installed/locked).
- `npm audit`, `npm ls`, `npm view`, `gh pr view`, `git diff`, `git show`.

## 8. Remediation plan

| Priority | Item |
|----------|------|
| Resolved | SEC-90-00: upgrade applied in this PR; merge is the remediation. |
| Low (follow-up) | SEC-90-01: bound the lyrics `segments` array. |
| Trivial | SEC-90-02: correct the CVSS figure in the PR description if it matters for records. |

## 9. Gate decision

**PASS** - the High advisory is resolved by the pinned patched version, the lockfile integrity is verified, the supply chain is clean, and no schema change weakens validation. No unresolved Critical/High/Medium findings; only Info-level hardening notes remain.

## 10. Pending items

- SEC-90-01 hardening (optional follow-up, not blocking).
- `.ai-team/context/project-context.md` referenced by the Security Lead brief does not exist in the repository (process/documentation gap, not security).
- Final merge is owned by the QA gate; the Security Lead does not merge.
