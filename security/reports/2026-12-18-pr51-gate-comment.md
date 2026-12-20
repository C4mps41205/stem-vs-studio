## Security gate retest - PR #51

**Gate: BLOCK** (H-01 remains an unresolved High finding)

Retest after remediation `6355cc9` and merge of `main` (`03da44f`). Full report: `security/reports/2026-12-18-pr51-retest.md`.

| ID | Status | Note |
|---|---|---|
| H-01 Auditor read-only not enforced | PARTIALLY FIXED | Deny list verified and enforced, but `bash: *` remains allow and patterns are prefix-anchored: `git -C . tag` executed while `git tag` is denied, and nested `powershell -Command "..."` executed. `git -C . push`, interpreter one-liners, `Copy-Item`/redirection and `wget`/`ssh` remain allowed. |
| M-01 No prompt-injection boundary | FIXED | Boundary present in all 8 security prompts. |
| M-02 `security-lead` primary | PARTIALLY FIXED | Mode kept by user preference; QA now requires a Security Lead gate comment for security-sensitive paths. |
| L-01 QA bash | PARTIALLY FIXED | force-push/reset/clean/rm denied; `git rebase`, `filter-branch` and refspec force remain. |
| L-02 Security Lead write scope | FIXED | edit: `*` deny, `security/reports/*` allow. |
| I-01 Unrelated web diff | FIXED | PR diff now only AI-team, docs and `opencode.json`. |
| I-02 BOM / trailing newline | STILL PRESENT | Info only. |
| M-03 (new) Gate comment forgeable | NEW - Medium | All agents share the `gh` identity and `gh pr comment` is not denied, so a fake gate comment can satisfy QA's rule. |

Path to CONDITIONAL: written acceptance of the H-01 residual (or closing the demonstrated bypasses) and fixing/accepting M-03 and L-01. No approval or merge from me - QA owns the merge.
