# Security Gate Report - PR #95 (CI pipeline: lint, audit, coverage, Postgres service, Docker builds)

- Date: 2026-12-20
- Task: M0-9 / issue #85
- PR: #95 `ci: add lint, audit, coverage, Postgres service and Docker builds`
- Repository: C4mps41205/stem-vs-studio
- Base: `m0/cleanup-foundation` | Head: `92ff2b3` (`ci/issue-85-pipeline`)
- Gate owner: Security Lead (security team)
- Gate decision: **PASS** (no Critical/High/Medium security findings) - see the CI caveat in sections 4 and 9

## 1. Scope

Security review of the CI/infrastructure change:

- `.github/workflows/ci.yml` rewritten (+122/-10): `permissions: contents: read`, concurrency, per-job timeouts, `lint`, `audit` matrix (root, `apps/api`, `apps/web`, `workers/audio-worker`, `npm audit --audit-level=high`), `api` (PostgreSQL 16 service, typecheck, `test:coverage`), `web` (coverage + build), `worker` (typecheck + coverage), `audio-processor` (Python unittest), `docker-build` (audio-worker and audio-processor images, build only), Node 22.
- `test:coverage` scripts in `apps/api`, `apps/web` and `workers/audio-worker` (the worker uses Node's `--experimental-test-coverage`).
- `@vitest/coverage-v8` 5.1.2 (MIT) devDependency in `apps/api` and `apps/web`.
- `apps/api/package-lock.json` and `apps/web/package-lock.json` re-indented by npm plus 12/9 added coverage packages.
- Root `package.json`: Prettier now also formats `.github/**/*.{yml,yaml}`.

Out of scope: Dockerfile content (not modified by this PR), application logic, QA test ownership.

## 2. Threat model (summary)

Assets: repository and CI workflow integrity, the GitHub Actions token, runner environment, dependency tree installed in CI and on developer machines, release artifacts built from the workflow.

Actors: anonymous/authenticated contributor opening a PR (possibly from a fork), malicious or compromised npm package / action / container image, someone who can modify the workflow on a branch.

Trust boundaries and entry points:
- PR-controlled code (workflow diff, `package.json`, lockfiles, tests, Dockerfiles) -> GitHub Actions runner.
- GitHub event context -> workflow expressions (`on`, `env`, `run`).
- npm registry -> lockfile -> `npm ci` (install-time scripts) -> test/build execution.
- GitHub Marketplace actions (`checkout@v4`, `setup-node@v4`, `setup-python@v5`) and `postgres:16-alpine` -> runner.
- Workflow `env` -> API test process (JWT/TOTP secrets, DB URLs).
- `docker build` -> local image only (no registry).

STRIDE focus: Tampering (supply chain, mutable action tags, lockfile), Spoofing (registry provenance), Elevation of privilege (install scripts / untrusted PR code), Information disclosure (secrets in workflow or logs), Denial of service (unbounded jobs).

## 3. Specialists involved

Planned team: infra-secrets-auditor, dependency-auditor, appsec-auditor, pentest-verifier.

Actual: this execution environment exposes no subagent/Task tool, so the Security Lead performed the infrastructure, dependency, secrets and CI-dynamic checks directly. Dynamic evidence was taken from the real CI run for the PR head (`gh pr checks` / `gh run view --job`), not from a local pentest. This limitation is recorded, not simulated.

## 4. Findings

| ID | Title | Severity | CVSS | CWE | CVE/GHSA | Location | Status |
|----|-------|----------|------|-----|----------|----------|--------|
| SEC-95-01 | Actions and Postgres image pinned by mutable tags, not commit SHAs | Low | - | CWE-829 | - | .github/workflows/ci.yml:20-23, 44-47, 64, 84-87, 107-110, 130-133, 153-156, 168 | Open (hardening) |
| SEC-95-02 | API CI job is red at head: unhandled PostgreSQL 57P01 during integration teardown | Info (non-security) | - | - | - | apps/api/src/modules/auth/auth.integration.test.ts:66; ci.yml `api` job | Open (QA / Tech Lead) |
| SEC-95-03 | Coverage transitives require Node >= 22 while the repo declares engines >= 20 | Info (non-security) | - | - | - | apps/api/package-lock.json, apps/web/package-lock.json, package.json | Open (DevOps) |
| SEC-95-04 | Untrusted PR code runs in CI (`npm ci`, tests, docker build) | Info | - | - | - | .github/workflows/ci.yml | Accepted (mitigated by design) |

No Critical, High or Medium findings.

### SEC-95-01 - mutable action/image tags (Low)

- Description: `actions/checkout@v4`, `actions/setup-node@v4`, `actions/setup-python@v5` and `postgres:16-alpine` are referenced by mutable tags. A compromised or re-pointed tag would execute attacker-controlled code with the workflow token (read-only here) and repository contents.
- Evidence: every `uses:` and the service `image:` in the head workflow use tags; there are no SHAs.
- Impact: limited in this workflow (no secrets, `contents: read`, no write/push), but it is the residual supply-chain path.
- Remediation: pin third-party actions to full commit SHAs (keep the version as a comment) and optionally the Postgres image to a digest; use Dependabot for updates.

### SEC-95-02 - API CI job red at head (Info, non-security)

- Description: in run 50586527839 the `api` job fails with exit code 1 even though `Test Files 18 passed (18)` and `Tests 234 passed (234)`. Vitest reports one unhandled error: PostgreSQL `FATAL 57P01 terminating connection due to administrator command` on client database `svs_it_*`.
- Cause (evidence-backed): the integration suite drops its throwaway database with `DROP DATABASE ... WITH (FORCE)` (`auth.integration.test.ts:66`) while a pooled client is still connected; `WITH (FORCE)` terminates it and the resulting socket error surfaces as unhandled.
- Impact: CI is not green, so per the protocol the PR is not merge-ready; this is a test-reliability defect, not a security vulnerability. The other jobs pass: `lint`, `audit` x4, `web`, `worker`, `audio-processor`, `docker-build`.
- Remediation: close the pool (`await pool.end()`) before dropping the database and/or tolerate `57P01` in teardown; re-run the job.

### SEC-95-03 - Node engine mismatch (Info, non-security)

- Description: the added `@vitest/istanbul-lib-*` transitives declare `engines.node >= 22`, while the root `package.json` declares `node >= 20` and the README states >= 20. CI now uses Node 22, so CI is fine.
- Impact: developers on Node 20 may get engine warnings and possibly a failing coverage run. Developer-experience only.
- Remediation: raise the documented engine to >= 22 or make coverage conditional.

### SEC-95-04 - untrusted PR code execution (Info, accepted)

- The workflow triggers on `pull_request` (not `pull_request_target`), has `permissions: contents: read` with no job-level overrides, uses no `${{ secrets.* }}` and interpolates no event-controlled strings into `run:` steps. Fork PRs therefore run with a read-only token and no secrets on ephemeral GitHub-hosted runners. `npm ci` lifecycle scripts and `docker build` from PR-controlled files remain the standard residual risk of any CI; acceptable here. The dummy JWT/TOTP values in `env` are obvious placeholders for the test process only.

## 5. Verification detail

- Workflow triggers and permissions: `on: push(main), pull_request`; top-level `permissions: contents: read`; no job overrides; no `pull_request_target`; no `secrets.` reference anywhere in `.github/workflows/` (only workflow is `ci.yml`); `${{ ... }}` used only in `concurrency` (`github.workflow`, `github.ref`), `matrix.directory`, and `env` literals - never in a shell command. `concurrency.cancel-in-progress: true`; timeouts 15-45 min bound every job.
- Base comparison: the base workflow had a single `test` job, no `permissions` block (default token), no timeouts and no Postgres. The PR is a strict least-privilege improvement.
- Services and credentials: `postgres:16-alpine`, throwaway `svs`/`change_me_dev` (same dev default as `.env.example`), port 5432 bound on the disposable runner only, health check `pg_isready`. `DATABASE_URL`/`TEST_DATABASE_URL` point to the runner-local service; `TEST_DATABASE_URL` targets the `postgres` maintenance database so the suite can create/drop `svs_it_*`.
- Docker steps: `docker build --tag ...` only; no `docker login`, no `push`, no registry credentials.
- Lockfile diff (-w, whitespace-insensitive): `apps/api/package-lock.json` +155/-1 and `apps/web/package-lock.json` +114/-0. The single deletion is the `"peer": true` metadata flag on existing `source-map-js@1.3.0`; no existing package version changed, nothing was removed. API adds 12 packages (`@babel/helper-string-parser`, `@babel/helper-validator-identifier`, `@babel/parser`, `@babel/types`, `@bcoe/v8-coverage`, `@vitest/coverage-v8`, `@vitest/istanbul-lib-coverage`, `@vitest/istanbul-lib-report`, `ast-v8-to-istanbul`, `js-tokens`, `magicast`, `tinyrainbow`); web adds the 9 that were not already present.
- Provenance: every added lockfile entry has a `https://registry.npmjs.org/` `resolved` URL and a sha512 `integrity`; all 13 unique added packages were independently checked with `npm view <pkg> dist.integrity` and match the lockfile exactly. Every added entry is `license: MIT`. No added entry has `hasInstallScript` and no `scripts` block was added.
- Audit: the CI `audit` matrix (which fails on high/critical) passes for all four directories in run 50586527839.
- Secrets: scanned all added lines of the workflow, `package.json` files and lockfiles for private keys, GitHub/AWS/Slack/OpenAI-style tokens and credential patterns. Only the dummy CI values (`JWT_ACCESS_SECRET: ci-access-secret-long-enough`, `JWT_REFRESH_SECRET`, `TOTP_ENCRYPTION_SECRET`, `POSTGRES_PASSWORD: change_me_dev`) matched; none is a real credential and they live only in the ephemeral runner.
- Dynamic evidence (CI run 50586527839, head 92ff2b3): `lint` pass, `audit (.)/(apps/api)/(apps/web)/(workers/audio-worker)` pass, `web` pass, `worker` pass, `audio-processor` pass, `docker-build` pass (2m17s); `api` fail (SEC-95-02).

## 6. Coverage checklist

| Check | Result |
|-------|--------|
| Threat model | Done |
| Workflow permissions / triggers / expression injection | Done |
| Action and image pinning | Done (SEC-95-01) |
| Secrets in workflow / lockfiles / package.json | Done (none real) |
| Postgres service credentials | Done (throwaway) |
| Docker steps push/login | Done (build only) |
| Lockfile provenance and integrity | Done (13/13 match registry) |
| Existing versions changed in lockfiles | Done (none; one `peer` flag removed) |
| Licenses of added packages | Done (all MIT) |
| Install scripts in added packages | Done (none) |
| npm audit (high/critical) | Done (CI matrix passes) |
| Dynamic CI verification | Done (run 50586527839) |
| Subagent delegation | Not available in this environment |

Unexplained gaps: none. The red `api` job is explained in SEC-95-02.

## 7. Tools and versions

- Node v22.17.0, npm 10.9.2, Docker 28.0.4, gh 2.108.0 (authenticated), git, PowerShell 5.1.
- `git diff -w`, `git show`, `npm view <pkg> dist.integrity`, `gh pr view/checks/run view --job`.

## 8. Remediation plan

| Priority | Item |
|----------|------|
| Before merge (QA) | SEC-95-02: fix the integration teardown (close the pool before `DROP DATABASE ... WITH (FORCE)` or ignore 57P01) and get the `api` job green. |
| Low | SEC-95-01: pin actions to commit SHAs (and optionally the Postgres image to a digest). |
| Trivial | SEC-95-03: align the documented Node engine with the coverage dependencies (>= 22). |

## 9. Gate decision

**PASS** for security: no Critical/High/Medium findings. The workflow is least-privilege (`contents: read`), uses no secrets, avoids `pull_request_target`, does not push images, and the added dependency set is MIT, integrity-verified against the public registry, install-script-free and audit-clean.

Caveat for the QA gate: CI is **not green** at head - the `api` job fails on an unhandled teardown error (SEC-95-02). The protocol requires green CI before merge, so the QA gate should hold the merge until that job passes. The Security Lead does not merge.

## 10. Pending items

- SEC-95-02 fix + re-run (owner: Tech Lead/QA).
- SEC-95-01 SHA pinning (optional hardening).
- Subagent delegation and a local dynamic pentest were unavailable in this environment; CI results were used as dynamic evidence instead.
