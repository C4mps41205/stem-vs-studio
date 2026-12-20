# Security gate retest - PR #51 (final)

- Date: 2026-12-18
- Scope: PR #51 `feat(ai-team): add security sector and QA quality gate`, branch `chore/issue-48-ai-team-security-sector`, head `d2050e5` (12 files: `.ai-team/**`, `docs/ai-team-protocol.md`, `opencode.json`)
- Reviewer: Security Lead, direct review (no specialist delegated; see Coverage)
- Tools: opencode 1.18.33, gh CLI, git, PowerShell 5.1 (Windows)

## Gate decision

**CONDITIONAL**

- No unresolved Critical/High finding blocks the PR: H-01 (High) has a written residual acceptance from the repository owner.
- M-02 remains a Medium finding that is only partially fixed and is **not** covered by the owner acceptance, so the gate cannot be PASS.
- Consequence: `qa-engineer.md` (L28) forbids merging with a BLOCK/CONDITIONAL gate. To reach PASS, M-02 must be fixed (`security-lead` -> `mode: subagent`) or accepted in writing by the owner.

## Threat model summary (STRIDE)

- Assets: repository integrity, the shared GitHub identity, local credentials/secrets, the developer machine, the PR gate decision itself.
- Actors: anonymous/authenticated user, another tenant, a manipulated auditor agent that ingests untrusted repo/PR content (prompt injection), a compromised dependency, a mistaken agent.
- Trust boundaries: agent prompt -> bash permission layer; agent -> GitHub API (`gh`); agent -> filesystem; agent -> network.
- Relevant STRIDE classes: Elevation of privilege (auditor escaping its claimed read-only role), Tampering (history rewrite, merge, file writes), Information disclosure (exfiltration of secrets), Repudiation (forgeable gate comments), Denial of service (destructive commands).

## Findings

| ID | Title | Severity | CVSS/CWE | Status (this retest) |
|---|---|---|---|---|
| H-01 | Auditor "read-only" is claimed, not enforced (bash `*` allow + denylist) | High | CWE-693 | ACCEPTED BY OWNER (named bypasses now denied; equivalent forms remain) |
| M-01 | No prompt-injection boundary while agents read untrusted content | Medium | CWE-77/94 | FIXED |
| M-02 | `security-lead` is `primary`, so the Tech Lead cannot delegate the gate | Medium | CWE-693 | PARTIALLY FIXED |
| M-03 | Gate comment forgeable; all agents share one GitHub identity | Medium | CWE-345 | ACCEPTED BY OWNER (technically still present) |
| L-01 | QA bash: force-push/history rewrite only prompt-prohibited | Low | CWE-250 | ACCEPTED BY OWNER (named vectors now denied) |
| L-02 | Security Lead report-only write scope not enforced | Low | CWE-732 | FIXED |
| I-01 | PR mixed the security sector with unrelated Font Awesome changes | Info | n/a | FIXED (PR diff is now AI-team, docs, `opencode.json` only) |
| I-02 | UTF-8 BOM and missing trailing newline | Info | n/a | STILL PRESENT |

### Status details

- **H-01 - ACCEPTED BY OWNER.** Previously proven bypasses are now denied at runtime (see Evidence). The owner accepted the residual in PR #51 comment `issuecomment-7844832150`: deny rules are defense in depth, not a sandbox; true containment needs OS-level sandboxing. Equivalent command forms still execute (e.g. `powershell -NoProfile -Command`, `node --input-type=... -e`, `cmd /d /c`), which is the accepted residual.
- **M-01 - FIXED.** Prompt-injection boundary present in all 8 security prompts (unchanged since the previous retest).
- **M-02 - PARTIALLY FIXED.** `opencode agent list` and `opencode.json` L82 still report `security-lead (primary)`. Mitigation: `qa-engineer.md` L27-28 now requires a Security Lead gate comment for security-sensitive paths and forbids merging on BLOCK/CONDITIONAL. Not accepted in the owner comment.
- **M-03 - ACCEPTED BY OWNER.** `gh pr comment` is still not denied for any security agent and all agents share the local `gh` identity. The owner accepted this: gate comments are advisory evidence, not authentication.
- **L-01 - ACCEPTED BY OWNER.** `qa-engineer` now denies `git rebase*`, `git filter-branch*`, `git push*+*`, `git push --force*`, `git push -f*`, `git reset*`, `git clean*`, `rm *`, `del *`, `Remove-Item*`. Residual equivalent forms (e.g. `git -C . push ...`) are accepted.
- **L-02 - FIXED.** `security-lead` edit: `*` deny, `security/reports/*` allow.
- **I-01 - FIXED.** Head `d2050e5` diff contains only `.ai-team/**`, `docs/ai-team-protocol.md` and `opencode.json`.
- **I-02 - STILL PRESENT.** `opencode.json` starts with a UTF-8 BOM (EF BB BF) and has no trailing newline. Info only.

## Evidence

1. **PR state:** `gh pr view 51 --json headRefOid,state,files` -> `headRefOid=d2050e536ff0c662eb75135f9298788cf19ee9bc`, state OPEN, 12 files.
2. **Commit `d2050e5`:** adds the deny entries to 8 security-agent blocks and to `qa-engineer` in `opencode.json` (`git show d2050e5 -- opencode.json`).
3. **Resolved configuration (`opencode debug agent`, opencode 1.18.33):** all 8 security agents resolve `git -C*`, `powershell -Command*`, `powershell -c*`, `pwsh -Command*`, `pwsh -c*`, `cmd /c*`, `cmd.exe*`, `node -e*`, `node --eval*`, `node -p*`, `wget*`, `ssh *`, `scp *`, `Copy-Item*` to `deny`. `qa-engineer` resolves the new history/force-push denies.
4. **Dynamic probes** in a session running under the `security-lead` rule block (same deny block as the auditors):
   - DENIED (previously proven bypasses): `git -C . tag`; `powershell -Command "Get-Location"`; `node -e "console.log('probe')"`; `Copy-Item .\docs\data-model.md $env:TEMP\...`; `ssh -V`; `scp -V`; `wget --version`.
   - DENIED (additional): `git status; git tag` (second segment checked); `git -c user.name=probe commit --dry-run`.
   - ALLOWED (residual, harmless probes): `powershell -NoProfile -Command "Get-Location"`; `node --input-type=commonjs -e "console.log('probe')"`; `cmd /d /c echo probe`.
5. **Owner acceptance:** PR #51 comment `issuecomment-7844832150`, author `C4mps41205`, association `owner`, verified from `gh pr view 51 --comments` (the `gh api` call to re-fetch the comment by ID was blocked by my own deny rules). It accepts the H-01 sandbox residual, the shared GitHub identity (M-03) and the L-01 residual, and states `.ai-team`/`opencode.json` are development-only tooling not shipped to the definitive environment.

## Coverage checklist

| Check | Status | Notes |
|---|---|---|
| PR head and diff | Verified | `gh pr view`, `git log`, `git show` |
| Security-agent deny block (8 agents) | Verified | resolved config + diff |
| `qa-engineer` history/force-push denies | Verified | resolved config |
| `security-lead` edit scope | Verified | resolved config |
| Named bypasses from the last retest dynamically denied | Verified | probes above |
| Exhaustive bypass enumeration | Unverified | glob denylist is inherently bypassable; other forms (aliases, quoting, `--%`, other `cmd` flags) were not all tested |
| `edit: deny` vs the `write` tool | Unverified | not exercised in this retest |
| Live agent behavior under injected content | Unverified | no dynamic prompt-injection run |
| Specialist audits (AppSec/Auth/Deps/Infra/Data/Web Client/Pentest) | Not delegated | scope is agent permission config only, no application code; the dynamic probes ran directly in the Security Lead session, which shares the rule block. Nothing is claimed for the specialists' areas. |

## Remediation plan

1. **M-02 (Medium, blocks CONDITIONAL -> PASS):** set `security-lead` to `mode: subagent`, or obtain explicit written acceptance, or document the manual agent switch in `tech-lead.md`/protocol.
2. **H-01 residual (optional, accepted):** add denies for `powershell -NoProfile*`, `node --input-type*`, `cmd /d*` or move to a read-only allowlist / OS sandbox.
3. **M-03 (optional, accepted):** require a machine-checkable gate artifact (the report file) instead of trusting a comment.
4. **I-02 (cosmetic):** strip the BOM and add a trailing newline.

## Pending items

- M-02 fix or written acceptance.
- Optional hardening of the H-01 residual and M-03.
- Exhaustive glob semantics and `write`-tool enforcement remain unverified.
