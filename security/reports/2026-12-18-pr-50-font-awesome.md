# Security Review - PR #50: migrate inline SVG icons to Font Awesome

- Date: 2026-12-18
- Scope: PR #50 diff only (`gh pr diff 50`), branch `feature/font-awesome-icons` -> `main`, 9 files, +83/-114
- Reviewer: Security Lead (no subagents used; the diff was fully verifiable directly and delegation would not have added value)
- PR head reviewed: `5c05e190e0e53da24e02f130b2e281fdc41bf393`
- Gate decision: **PASS**

## 1. Scope and threat model

Assets: user accounts/sessions (unchanged by this PR), the web client bundle served to users, uploaded audio and derived stems/exports (not touched by this PR), the build/CI pipeline that installs dependencies.

Actors: anonymous visitor, authenticated user, malicious/compromised npm dependency, attacker controlling upstream package or registry response, malicious file (not relevant here).

Trust boundaries and entry points crossed by this diff:
1. npm registry -> developer machine / CI (`@fortawesome/fontawesome-free` added to `apps/web`).
2. Dependency CSS/font -> browser rendering (global CSS imported in `main.ts`, webfont classes used in Vue templates).
3. Template data -> DOM class attributes (`:class` bindings in `AppShell.vue`).
4. Rendered icons -> assistive technology (`aria-hidden`, accessible names).

STRIDE summary: Spoofing/Tampering - package substitution or tampered tarball (checked via lockfile integrity vs registry). Repudiation - n/a. Information disclosure - CSS `url()` could beacon externally (checked). Denial of service - lockfile/platform metadata churn, bundle size. Elevation of privilege - class/DOM injection from untrusted data (checked).

## 2. Coverage checklist

| Area | Checked | Method / evidence |
|---|---|---|
| Dependency identity/version | Yes | `apps/web/package-lock.json`: `@fortawesome/fontawesome-free@7.3.1`, `resolved` npmjs tarball, `sha512-wmglKKPDIkgV3aWlZzWECCPoGIkYCulzBwxG9+w7rc5BGapZ6cPMpoPOT8k36J0Ni7PPX6c/rsoMWfS4d1MUMg==` |
| Registry integrity match | Yes | `npm view @fortawesome/fontawesome-free@7.3.1 dist.integrity` returned the same sha512 (exact match) |
| Transitive dependencies | Yes | Package `dependencies: {}`; lockfile entry has no `dependencies` |
| Install scripts / build-time execution | Yes | Installed package.json has no `scripts` field; lockfile entry has no `hasInstallScript` |
| Known CVEs/advisories | Yes | `npm audit` in `apps/web`: 0 advisories for Font Awesome. 7 moderate findings are pre-existing dev-only chains (`vue-tsc`, `@vue/test-utils`, `js-beautify`, `glob`, `minimatch`, `editorconfig`, `@vue/language-core`), untouched by this PR. No CVE IDs assigned to Font Awesome. |
| Package contents | Yes | Only CSS/font assets used. CSS contains no external URLs, no `data:` URIs, no `@import`; `solid.css` references only `../webfonts/fa-solid-900.woff2` |
| Built output | Yes | Existing build `apps/web/dist`: only `fa-solid-900-IAB4Droh.woff2` (119,488 B) + bundled CSS; all `url()` references resolve to the local font; JS entry of the package is not imported |
| Lockfile diff hygiene | Yes | Compared base vs PR lockfile programmatically: only new key is the Font Awesome package; no `version`/`integrity`/`resolved` changes for any other package (35 metadata-only diffs, see L2) |
| CI install mode | Yes | `.github/workflows/ci.yml` uses `npm ci` (lockfile enforced); PR #50 CI check `test` passed |
| XSS / DOM injection | Yes | No `v-html` in `apps/web`; all icon classes are static literals or `icons[item.icon]` from a static map keyed by static `navGroups` config (`AppShell.vue`); no user/API data reaches class attributes; webfont `::before` content is not scriptable |
| CSP | Yes (repo) | No CSP for the web client exists in the repo (`index.html` has no CSP meta; `helmet()` in `apps/api` only affects API responses). No CSP regression; see I3 |
| A11y - decorative icons | Yes | All 22 `<i>` icon elements in the PR are `aria-hidden="true"` or children of an `aria-hidden="true"` container (checked every occurrence at PR head) |
| A11y - icon-only controls | Yes | Play/pause (`:aria-label` dynamic), loop (`aria-label` + `aria-pressed`), rewind/forward, sidebar collapse, track actions menu, timeline settings, scroll left/right all keep accessible names; export summary keeps visible text |
| Icon class existence | Yes | All 19 `fa-*` classes used are defined in `fontawesome.css` of 7.3.1 (avoids silently blank icons) |
| Runtime visual / screen-reader behavior | **Unverified** | Not exercised in a browser. Reason: static CSS-only change; CI build/tests pass; UX validation belongs to the QA gate |
| Deployed CSP of web hosting | **Unverified** | Web hosting/deployment config is not in this repository |
| Lockfile reproducibility with project npm | **Unverified** | No `.nvmrc`/`engines`/`packageManager` pin; local npm 10.9.2, CI Node 20 |

## 3. Findings

No Critical, High or Medium security findings attributable to this PR.

### L1 - Caret range on a new runtime dependency - Low
- Confidence: High
- CWE: CWE-1104 (use of unmaintained/component drift; defense-in-depth)
- Location: `apps/web/package.json` - `"@fortawesome/fontawesome-free": "^7.3.1"`
- Description: The manifest allows any future 7.x version. CI and deployments use `npm ci`, so installs are pinned by the lockfile; the risk only materializes for ad-hoc installs that rewrite the lockfile.
- Impact: Low - a future minor/patch could theoretically introduce a regression/advisory without a deliberate upgrade decision.
- Evidence: `package.json` diff; `package-lock.json` pins 7.3.1; CI uses `npm ci`.
- Remediation: Pin exactly `7.3.1` (or rely on Dependabot-style reviewed upgrades).
- Status: Open (Low, non-blocking)

### L2 - Lockfile churn unrelated to the dependency addition - Low
- Confidence: High
- CWE: n/a (supply-chain hygiene)
- Location: `apps/web/package-lock.json`
- Description: 35 metadata-only changes generated by a different npm version: `dev: true` added to platform-specific optional binaries (`@rolldown/binding-*`, `lightningcss-*`, `fsevents`, `jiti`), `libc` fields removed from `@tailwindcss/oxide-*`, `jiti` `devOptional` -> `dev`. No package version, `resolved` or `integrity` changed.
- Impact: Low - no code change; could affect optional-dependency selection on some platforms and makes future lockfile diffs noisy.
- Evidence: Programmatic base-vs-PR lockfile comparison (only Font Awesome added; no version/integrity changes).
- Remediation: Regenerate the lockfile with the project's canonical npm version when one is standardized.
- Status: Open (Low, non-blocking)

### I1 - Full icon CSS shipped - Info
- Location: `apps/web/src/main.ts`, `apps/web/dist/assets/index-h85R4F5J.css` (~103 kB)
- Description: `fontawesome.css` ships every icon definition plus a 119 kB solid woff2. No security impact (static CSS/font, no script); noted only because it is the main trade-off of the webfont approach described in the PR.

### I2 - No npm provenance attestation for the package version - Info
- Evidence: `npm view @fortawesome/fontawesome-free@7.3.1 dist.attestations` returned nothing.
- Description: Trust rests on registry TLS plus the lockfile integrity hash. Optional hardening: verify npm signatures/provenance where available.

### I3 - Web client has no CSP today; webfont needs `font-src 'self'` when one is added - Info
- Evidence: no CSP meta in `apps/web/index.html`; no web-server config in the repo; `helmet()` only in `apps/api/src/app.ts`.
- Description: This PR does not weaken any CSP. When a CSP is introduced for the SPA, it must allow `font-src 'self'` (woff2 is same-origin) and `style-src 'self'` (external stylesheet; no `'unsafe-inline'` is required by this change).

## 4. Positive verifications

- Dependency is pinned in the lockfile with an integrity hash that matches the npm registry; no transitive deps and no install scripts.
- The app imports only CSS; the package JS entry is not bundled, so the webfont path adds no executable code.
- No external font/CDN request at runtime: built CSS references only the locally bundled woff2.
- Removal of inline SVG paths reduces markup complexity with no scriptable SVG introduced.
- Accessibility attributes were preserved for every migrated icon.

## 5. Tools and versions

- `gh` (PR diff/view/checks/comment), git, Node v22.17.0, npm 10.9.2, PowerShell 5.1 on Windows.
- Static analysis: manual diff review + `git grep` at PR head + programmatic lockfile comparison + built-CSS `url()` extraction.
- No dynamic/browser test was run; no external target was touched.

## 6. Remediation plan

| ID | Severity | Action | Priority |
|---|---|---|---|
| L1 | Low | Pin exact version in `package.json` (optional) | P3 |
| L2 | Low | Regenerate lockfile with canonical npm when standardized (optional) | P3 |
| I1-I3 | Info | No action required for this PR; include `font-src 'self'`/`style-src 'self'` when adding a CSP | P4 |

Pre-existing (out of scope, tracked separately): 7 moderate npm audit findings in dev tooling (`vue-tsc`, `@vue/test-utils`, `js-beautify`, `glob`, `minimatch`, `editorconfig`, `@vue/language-core`).

## 7. Gate decision

**PASS** - no unresolved Critical/High/Medium findings in the PR diff; only Low/Info items remain. Remaining unverified items (runtime visuals/a11y, deployed CSP, lockfile reproducibility) are non-security-blocking and belong to QA/UX or deployment configuration. This review does not approve or merge the PR; the QA gate owns the merge.
