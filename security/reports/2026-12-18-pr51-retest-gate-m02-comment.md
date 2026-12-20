## Security gate retest - PR #51 (M-02)

**Gate: PASS**

Retest at head `12c4194` (opencode 1.18.33). M-02 is FIXED: commit `12c4194` sets `security-lead` to `mode: "all"`.

| ID | Finding | Severity | Status |
|---|---|---|---|
| M-02 | `security-lead` primary, gate not delegable | Medium | FIXED - mode `all` (primary + subagent) |
| H-01 | Auditor read-only not enforced | High | ACCEPTED BY OWNER (#issuecomment-7844832150) |
| M-03 | Gate comment forgeable / shared gh identity | Medium | ACCEPTED BY OWNER |
| L-01 | QA force-push/history rewrite | Low | ACCEPTED BY OWNER |
| M-01, L-02, I-01 | - | - | FIXED |
| I-02 | BOM / missing trailing newline | Info | Still present (cosmetic) |

### Evidence
- `opencode debug agent security-lead` -> `"mode": "all"`.
- `opencode agent list` -> `security-lead (all)` (previously `(primary)`).
- `opencode.json` L81-82 and `git show 12c4194` confirm the one-line change (1 insertion, 1 deletion); permissions unchanged.

Mode `all` keeps the agent usable as a primary agent and makes it delegable as a subagent, so the Tech Lead can invoke the security gate.

No unaccepted High/Medium remains: H-01/M-03/L-01 are accepted in writing by the owner and M-02 is fixed. Coverage limits from the prior retest (exhaustive glob bypass enumeration, `edit: deny` vs the `write` tool, live injection) are unchanged and belong to the accepted H-01 residual.

Full report: `security/reports/2026-12-18-pr51-retest-gate-m02.md`.

No approval, merge, commit, push or source change was made by this review; QA owns the merge.
