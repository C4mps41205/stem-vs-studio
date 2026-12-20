**Security gate: PASS** - PR #93 (M0-6 / issue #82)

No Critical/High/Medium findings. Full report: `security/reports/2026-12-20-pr-93-lint-format-security.md` (kept local, not committed).

**Verified**
- Formatting sweep: base tree re-formatted with the PR's own Prettier config and diffed against head - no hidden logic changes beyond the reviewed fixes (console -> logger, mailer fallback, 7 any -> Express types, preserve-caught-error, prefer-const, no-useless-assignment).
- Mailer: token-bearing body is logged only at debug when `NODE_ENV === "development"`; `NODE_ENV` is enum-validated, and production logs only `to`/`subject`. No token path to production logs.
- `auth.routes.ts` typing refactor is behavior-preserving (login/refresh destructuring equivalent; cookie attributes unchanged).
- Supply chain: 7 dev-only deps, all MIT, all resolved from registry.npmjs.org with sha512 integrity, no install scripts, no copyleft transitives; root `npm audit` = 0 vulnerabilities.
- No secrets introduced (only pre-existing test fixtures matched).

**Findings**
- Low SEC-93-01: mail-fallback token logging has no automated regression test (follow-up).
- Info SEC-93-02: residual body log requires `NODE_ENV=development` AND `LOG_LEVEL=debug` (accepted; optional token redaction).
- Info SEC-93-03: tooling engines require Node ^20.19/^22.13 vs README ">= 20" (non-security, DevOps/QA).

**Remediation:** only the optional Low test follow-up. Gate is PASS; merge remains with the QA gate.
