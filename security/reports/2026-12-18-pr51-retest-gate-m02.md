# Security gate retest addendum - PR #51 (M-02)

- Date: 2026-12-18
- Scope: narrow retest of M-02 only, after commit `12c4194` (`security-lead` mode `primary` -> `all`)
- PR: #51 `feat(ai-team): add security sector and QA quality gate`, branch `chore/issue-48-ai-team-security-sector`, head `12c419418f54007a50d9bb10d7ef7976abcc3203`
- Reviewer: Security Lead, direct review (no specialist delegated; scope is one config line)
- Tools: opencode 1.18.33, gh CLI, git 2.x, PowerShell 5.1 (Windows)

## Gate decision

**PASS**

- No unresolved Critical/High: H-01 (High) has a written residual acceptance from the repository owner.
- No unaccepted Medium: M-02 is FIXED; M-03 is accepted in writing.
- L-01 accepted, L-02 fixed, M-01 fixed, I-01 fixed; only Info I-02 remains (cosmetic BOM/trailing newline).

## M-02 - FIXED

- Location: `opencode.json` L81-82.
- Description: `security-lead` was `mode: primary`, so the Tech Lead could not delegate the security gate (CWE-693).
- Evidence:
  1. `git show 12c4194 -- opencode.json`: only change is `"mode": "primary"` -> `"mode": "all"` (1 file, 1 insertion, 1 deletion).
  2. `opencode.json` L81-82: `"security-lead": { "mode": "all", ... }`.
  3. `opencode debug agent security-lead` (opencode 1.18.33): `"name": "security-lead", "mode": "all"`.
  4. `opencode agent list`: `security-lead (all)` (previously `security-lead (primary)`).
- Impact of the fix: mode `all` keeps the agent selectable as a primary agent and makes it available to the Task tool as a subagent, so the Tech Lead can invoke the security gate. The permission surface is unchanged by this commit (only the mode line changed).
- Residual: none for M-02.

## Other findings (unchanged from the previous retest)

| ID | Title | Severity | Status |
|---|---|---|---|
| H-01 | Auditor "read-only" claimed, not enforced | High | ACCEPTED BY OWNER |
| M-01 | No prompt-injection boundary | Medium | FIXED |
| M-02 | `security-lead` primary, gate not delegable | Medium | FIXED (this retest) |
| M-03 | Gate comment forgeable / shared gh identity | Medium | ACCEPTED BY OWNER |
| L-01 | QA force-push/history rewrite | Low | ACCEPTED BY OWNER |
| L-02 | Security Lead report-only write scope | Low | FIXED |
| I-01 | Unrelated web diff in PR | Info | FIXED |
| I-02 | UTF-8 BOM and missing trailing newline | Info | STILL PRESENT (cosmetic) |

Owner acceptance: PR #51 comment `issuecomment-7844832150`, author `C4mps41205`, association `owner`, verified via `gh pr view 51 --comments`. It accepts the H-01 sandbox residual, the shared GitHub identity (M-03) and the L-01 residual, noting the AI-team config is development-only tooling.

## Coverage checklist

| Check | Status | Notes |
|---|---|---|
| PR head matches the retested commit | Verified | `gh pr view 51 --json headRefOid` = `12c4194...`, equal to local `HEAD` |
| `security-lead` resolved mode | Verified | `opencode debug agent security-lead` |
| Agent roster entry | Verified | `opencode agent list` -> `security-lead (all)` |
| Config diff for the fix | Verified | `git show 12c4194` |
| Permission surface regression | Verified | commit touches only the `mode` line |
| Owner acceptance of remaining findings | Verified | `gh pr view 51 --comments` |
| Exhaustive glob bypass enumeration | Unverified (unchanged) | Part of the accepted H-01 residual |
| `edit: deny` vs the `write` tool | Unverified (unchanged) | Not exercised; no new change in this commit |
| Live agent behavior under injected content | Unverified (unchanged) | No dynamic prompt-injection run |
| Application data model / auth docs | Out of scope | `docs/data-model.md`, `docs/auth-validation.md` exist but are unrelated to this config-only retest |

## Remediation plan

1. I-02 (optional, Info): strip the BOM and add a trailing newline to `opencode.json`.

## Pending items

- I-02 cosmetic cleanup (optional).
- No approval, merge, commit, push or source change was made by this review; the QA gate owns the merge.
