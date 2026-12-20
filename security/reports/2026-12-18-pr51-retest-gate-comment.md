## Security gate retest - PR #51 (final)

**Gate: CONDITIONAL**

No unresolved High blocks the PR (H-01 is accepted in writing by the owner), but M-02 is still an unresolved Medium without written acceptance, so the gate is not PASS. Note: per `qa-engineer.md`, QA must not merge with a CONDITIONAL gate.

Retest at head `d2050e5` with opencode 1.18.33. Full report: `security/reports/2026-12-18-pr51-retest-gate.md`. Owner acceptance `#issuecomment-7844832150` verified via `gh pr view 51 --comments` (author C4mps41205, owner).

| ID | Finding | Severity | Status |
|---|---|---|---|
| H-01 | Auditor read-only not enforced (denylist) | High | ACCEPTED BY OWNER - previously proven bypasses now denied; equivalent forms remain (accepted residual) |
| M-01 | No prompt-injection boundary | Medium | FIXED |
| M-02 | `security-lead` is `primary`, gate not delegable | Medium | PARTIALLY FIXED - still primary; QA now requires a gate comment |
| M-03 | Gate comment forgeable / shared gh identity | Medium | ACCEPTED BY OWNER - technically still present |
| L-01 | QA force-push/history rewrite | Low | ACCEPTED BY OWNER - rebase, filter-branch, force refspec and force push now denied |
| L-02 | Security Lead write scope | Low | FIXED |
| I-01 | Unrelated web diff in PR | Info | FIXED |
| I-02 | BOM / missing trailing newline | Info | STILL PRESENT |

### Evidence
- Resolved config (`opencode debug agent`): all 8 security agents deny `git -C*`, `powershell -Command*`, `pwsh`, `cmd /c`, `node -e`/`--eval`/`-p`, `wget`, `ssh`, `scp`, `Copy-Item`; `qa-engineer` denies `git rebase*`, `git filter-branch*`, `git push*+*`, `git push --force*`, `git push -f*`.
- Runtime probes under the same rule block: the previously proven bypasses are DENIED (`git -C . tag`, `powershell -Command`, `node -e`, `Copy-Item`, `ssh -V`, `scp -V`, `wget --version`, and compound `git status; git tag`).
- Residual equivalent forms still execute: `powershell -NoProfile -Command`, `node --input-type=commonjs -e`, `cmd /d /c` - this is the accepted H-01 residual.

### To reach PASS
Fix M-02 (`security-lead` -> `mode: subagent`) or record explicit written acceptance of it. Optional (already accepted): harden the H-01 residual and M-03, and fix I-02 (cosmetic).

No approval, merge, commit, push or source change was made by this review.
