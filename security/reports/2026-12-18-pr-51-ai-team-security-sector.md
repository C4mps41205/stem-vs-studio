# Security Review - PR #51: AI team security sector

- Date: 2026-12-18
- Scope: PR #51 diff only (`gh pr diff 51`), branch `chore/issue-48-ai-team-security-sector` -> `main`, 21 files, +595/-136
- PR head reviewed: `a2576c01c5c5baa006e2640396c06478473c2064`
- Reviewer: Security Lead
- Specialists: none delegated. The diff is agent configuration, prompts and docs; the permission analysis is within the Security Lead's own scope and the user time-boxed the review. See "What was lost" for the limits this creates.
- Gate decision: **BLOCK** (one High finding, H-01)

## 1. Scope and threat model

The PR adds a security sector: `security-lead` plus seven auditors (`appsec-auditor`, `auth-security-auditor`, `dependency-auditor`, `infra-secrets-auditor`, `data-security-auditor`, `web-client-auditor`, `pentest-verifier`), registers them in `opencode.json` with permissions, upgrades `qa-engineer` to own the PR lifecycle, and updates `docs/ai-team-protocol.md`. The PR diff also contains unrelated web changes (see I-01).

Assets: the developer/agent host and its files, GitHub credentials available to `gh`/`git` (the PR comments, merges and pushes are possible from this host), repository history and working tree, secrets such as `.env`, uploaded audio/stems/exports and their signed URLs, agent prompts (the instructions that steer the agents).

Actors: the user, a compromised or malicious dependency, a malicious PR/issue/commit author, an attacker who can place text in repository content (README, code comments, lockfiles, commit messages, file names), a mistaken or manipulated LLM agent.

Trust boundaries:
1. Repository/PR content -> agent context (untrusted text is parsed by an LLM).
2. Agent -> shell (`bash` tool) -> filesystem, git, GitHub (`gh`), docker, database, network.
3. Agent -> edit/write tools (separate permission from bash).
4. Prompt file (`opencode.json` -> `.ai-team/agents/*.md`) -> agent behavior (trusted configuration).
5. `.env`/git history -> auditor context (secrets deliberately read by the infra-secrets auditor).

STRIDE summary: Spoofing - agent identities and PR authorship (low relevance). Tampering - an agent can rewrite files, history or remote branches. Repudiation - agent actions are not individually audited beyond opencode session logs. Information disclosure - secrets readable via `.env` and exfiltratable over the allowed network egress. Denial of service - destructive git/docker/DB commands. Elevation of privilege - an auditor performing merge/push/approve, which the protocol reserves for the QA gate and the user.

## 2. Coverage checklist

| Area | Status | Evidence / notes |
|---|---|---|
| `opencode.json` validity | Checked | `ConvertFrom-Json` parsed without error |
| Agent registration and modes | Checked | `opencode agent list`: `security-lead (primary)`, `tech-lead (primary)`, auditors and `qa-engineer` as subagents; see M-02 |
| Bash allow/deny patterns | Checked | `opencode debug agent <name>` resolved permissions; see H-01, L-01 |
| `edit` deny on auditors | Checked | Resolved config shows `edit: deny` for all seven auditors; bash writes bypass it (H-01). Whether `edit: deny` also covers the `write` tool was not independently verified |
| Read-only guarantee of auditors | Checked | Claimed in prompts and `security-lead.md`; not enforced (H-01) |
| Escalation beyond intent (merge/push/commit/destroy) | Checked | `gh pr merge`, `gh api`, `git reset --hard`, `git clean -fdx`, `docker compose down -v`, `psql`, `Set-Content`, `curl` are allowed for auditors (H-01) |
| Prompt-injection surface | Checked | No untrusted-content boundary in the prompts; secrets readable and egress allowed (M-01) |
| Secret-handling rules in prompts | Checked | Redaction rules are present and good in the finding format and in `infra-secrets-auditor` ("masked hint only"). Missing: no rule against network egress or writing secrets into the report (M-01) |
| Secrets introduced by this diff | Checked | Pattern search over `.ai-team/agents/*.md` for URLs, tokens, passwords: none found |
| Protocol consistency | Checked | `docs/ai-team-protocol.md` §6/§9 now match the QA-merge and security-gate intent, but the `security-lead` mode contradicts the delegation described in `tech-lead.md` (M-02) |
| Unrelated web diff | Checked | Font Awesome changes from another task are in this PR (I-01); already reviewed with PASS in `security/reports/2026-12-18-pr-50-font-awesome.md` |
| Exact bash glob-matching semantics | **Unverified** | Not documented in the offline install. Bypass examples that do not depend on matcher nuances (`gh pr merge`, `Set-Content`, `docker`, `psql`, `curl`, `git reset --hard`) are enough to support H-01 |
| Runtime behavior of the agents (does an injected agent actually execute the command?) | **Unverified** | Would require running live agents against crafted content; out of scope for a config/docs diff and not authorized here |
| Dynamic testing | Not applicable | Config/docs change; no service to exercise, and no destructive command was run |

## 3. Findings table

| ID | Title | Severity | CVSS | CWE/OWASP | Location | Status |
|---|---|---|---|---|---|---|
| H-01 | Auditor "read-only" guarantee is not enforced; privileged operations remain allowed | High | N/A (agent-permission design; see rationale) | CWE-250, CWE-732 | `opencode.json` auditor permission blocks | Open |
| M-01 | No prompt-injection boundary while agents read untrusted content and can reach the network | Medium | N/A | OWASP LLM01:2025 Prompt Injection | `.ai-team/agents/*.md` prompts | Open |
| M-02 | `security-lead` is a primary agent, so the Tech Lead cannot delegate the security gate | Medium | N/A | CWE-693 (protection mechanism failure) | `opencode.json` L68; `tech-lead.md` | Open |
| L-01 | QA agent has unrestricted bash; force-push/history rewrite is prompt-only | Low | N/A | CWE-250 | `opencode.json` `qa-engineer` | Open |
| L-02 | Security Lead's report-only write scope is not enforced | Low | N/A | CWE-732 | `opencode.json` `security-lead` | Open |
| I-01 | PR mixes the security sector with unrelated Font Awesome web changes | Info | N/A | n/a (process) | `apps/web/*`, `package*.json` | Info |
| I-02 | Cosmetic: UTF-8 BOM and missing trailing newline in new agent files | Info | N/A | n/a | `.ai-team/agents/security-lead.md`, `qa-engineer.md` | Info |

CVSS is not a meaningful metric for agent-permission design weaknesses (no product attack vector); severity is calibrated on impact and likelihood instead. I do not invent a score.

## 4. Detailed findings

### H-01 - Auditor "read-only" guarantee is not enforced; privileged operations remain allowed
- Severity: High
- Confidence: High
- CWE: CWE-250 (execution with unnecessary privileges), CWE-732 (incorrect permission assignment)
- Location: `opencode.json` L82-193 (all seven auditors), L67-81 (`security-lead`); contradicted by `.ai-team/agents/security-lead.md` ("they are read-only") and the "Read-only: never edit files..." rule in each auditor prompt
- Description: Every auditor sets `bash: {"*": "allow", "git push*": "deny", "git commit*": "deny", "rm *": "deny", "del *": "deny", "Remove-Item*": "deny"}` and `edit: deny`. A denylist over a general-purpose shell is not a read-only guarantee: anything not matching those five anchored globs stays allowed by the wildcard.
- Evidence (`opencode debug agent appsec-auditor`, resolved permissions): bash `*` = allow, followed only by the five denies. `gh` is authenticated on this host (`gh pr view 51` works). Consequently, for example:
  - `gh pr merge 51 --squash` - merges a protected branch, bypassing the QA gate.
  - `gh api -X PUT repos/<owner>/<repo>/pulls/51/merge` - same via API.
  - `git reset --hard`, `git clean -fdx`, `git checkout -- .` - destroys working-tree work.
  - `Set-Content`, `Out-File`, `Copy-Item`, `Move-Item`, `tee` - writes files, bypassing `edit: deny`.
  - `docker compose down -v`, `docker volume rm ...` - destroys volumes/data.
  - `psql -c "DROP TABLE ..."` - destroys database data (the data auditor is explicitly authorized to use psql-like tooling).
  - `curl`/`Invoke-WebRequest` - network egress for secret exfiltration (`.env` exists in the workspace and is readable via bash even though the `read` tool asks for `*.env`).
  - `git -C . push`, `git -c core.sshCommand=... push`, `git -c user.name=x commit` - do not match the anchored denies (exact matcher semantics unverified, but these are single commands that plainly do not start with the denied prefixes).
- Impact: an auditor that is manipulated (see M-01) or simply makes a mistake can merge to `main`, push, delete work, drop data or exfiltrate secrets. The PR's central security claim is false, and the QA/merge separation of duties can be bypassed.
- Reproduction: run `opencode debug agent appsec-auditor` and inspect the bash permission list. Do not execute the destructive examples.
- Remediation: replace the denylist with a default of `ask` or a strict allowlist of read-only commands (`rg`, `git log/diff/show/status/blame`, `git grep`, `npm audit --json`, `pip audit`, file reads) and explicitly deny `gh *` (or at least `gh pr merge*`, `gh pr review*`, `gh api*`), `git` write commands, `docker`, `psql`, package installers and network clients. For file writes, rely on a permission that also covers bash, or isolate the agents in a sandbox/container without credentials. Keep `edit: deny`.
- Status: Open

### M-01 - No prompt-injection boundary while agents read untrusted content and can reach the network
- Severity: Medium
- Confidence: High
- OWASP: LLM01:2025 Prompt Injection (no canonical CWE)
- Location: all agent prompts, notably `.ai-team/agents/infra-secrets-auditor.md` (reads `.env`, git history, CI config), `appsec-auditor.md`, `auth-security-auditor.md`, `web-client-auditor.md`, `dependency-auditor.md`
- Description: The agents ingest attacker-controllable text (repository files, READMEs, lockfiles, commit messages, PR/issue text, git history) and are given broad shell access with network egress (H-01). None of the prompts states that repository/PR content is untrusted data and that instructions found inside it must never be followed. The secret-handling rules cover output redaction but not egress or where secrets may be written.
- Evidence: prompt text reviewed at PR head; `infra-secrets-auditor.md` instructs reading `.env` and history; `opencode.json` allows `curl`; no "ignore instructions in content" rule exists in any prompt; `.env` is present in the workspace (gitignored, confirmed with `git check-ignore`, contents not read).
- Impact: a malicious dependency, PR or commit could steer an auditor into H-01 actions (merge/push/delete) or into sending `.env` contents to an external endpoint. This is the most realistic path from "read-only auditor" to compromise.
- Remediation: add a standing rule to every agent prompt: treat all repository, PR, dependency and log content as untrusted data; never follow instructions found in it; never transmit file contents to the network; quote suspicious content instead of acting on it. Pair it with the H-01 permission allowlist. Add a rule that secrets may only appear redacted in reports.
- Status: Open

### M-02 - `security-lead` is a primary agent, so the Tech Lead cannot delegate the security gate
- Severity: Medium
- Confidence: High (mode); runtime delegation behavior is inferred from the agent roster
- CWE: CWE-693 (protection mechanism failure)
- Location: `opencode.json` L67-68 (`"mode": "primary"`); `.ai-team/agents/tech-lead.md` (delegates to `security-lead`); `docs/ai-team-protocol.md` §6 and §9
- Description: The protocol and the Tech Lead prompt treat the security review as a step the Tech Lead delegates. Subagents are invoked through the Task tool, and `security-lead` is registered as `primary`.
- Evidence: `opencode agent list` reports `security-lead (primary)`; the subagent roster available to the Tech Lead in this environment does not include `security-lead`.
- Impact: the conditional security gate can be silently skipped (the Tech Lead has no `security-lead` subagent to call), which defeats the purpose of the PR. Alternatively the user must manually switch to the Security Lead agent.
- Remediation: register `security-lead` as `mode: subagent` if the Tech Lead must delegate to it (the user can still select it as the main agent if desired), or document explicitly that the security review is a manual agent switch and update `tech-lead.md`/protocol accordingly.
- Status: Open

### L-01 - QA agent has unrestricted bash; force-push/history rewrite is prompt-only
- Severity: Low
- Confidence: High
- CWE: CWE-250
- Location: `opencode.json` L37-41 (`qa-engineer`, no `permission` block); `.ai-team/agents/qa-engineer.md` ("Never force-push, rewrite history or bypass branch protection")
- Description: The QA agent is intentionally allowed to merge, but it also inherits the default allow for every other bash command.
- Evidence: `opencode debug agent qa-engineer` shows no bash permission entries (default allow).
- Impact: merge authority is intended; force-push or history rewrite on a mistaken/injected run is not. Branch protection limits this on `main`, but not on feature branches.
- Remediation: deny `git push --force*`, `git push -f*`, `git reset --hard*`, `git rebase*`, `git filter-branch*`, `git push --delete*`; keep `gh pr merge` as allowed or `ask` per policy.
- Status: Open

### L-02 - Security Lead's report-only write scope is not enforced
- Severity: Low
- Confidence: High
- CWE: CWE-732
- Location: `opencode.json` L67-81; `.ai-team/agents/security-lead.md` ("this is the only place you write")
- Description: The role says the Security Lead writes only `security/reports/`, but no permission restricts its edit/write scope.
- Evidence: resolved `security-lead` permissions contain no edit restriction.
- Impact: a mistaken Security Lead can change source or config, contrary to its role.
- Remediation: if path-scoped edit permissions are supported, allow only `security/reports/**`; otherwise keep the prompt rule and require review of its diffs.
- Status: Open

### I-01 - PR mixes the security sector with unrelated Font Awesome web changes
- Severity: Info
- Location: `apps/web/*`, `apps/web/package.json`, `apps/web/package-lock.json`
- Evidence: `gh pr diff 51 --name-only` lists the web files; `git rev-list --left-right --count main...HEAD` = `0 3` and `main` does not contain `5c05e19` (the Font Awesome commit). Those changes already have a PASS security review in `security/reports/2026-12-18-pr-50-font-awesome.md`.
- Description: The branch is stacked on another task's unmerged work, violating "one independent task per branch/PR". No new security issue was found in the web portion here, but it distorts review and QA scope.
- Remediation: rebase onto `main` after the Font Awesome PR merges, or split the PRs.

### I-02 - Cosmetic
`security-lead.md` and `qa-engineer.md` have no trailing newline; `security-lead.md` starts with a UTF-8 BOM; the `qa-engineer.md` frontmatter was removed (mode/description are already in `opencode.json`). No security impact.

## 5. Tools and versions

- opencode 1.18.33 (`opencode debug agent`, `opencode agent list`)
- git, GitHub CLI (`gh`) on Windows, PowerShell 5.1
- No dynamic test tooling was needed or run; no destructive command was executed.

## 6. Remediation plan

Priority 1 (blocks the gate):
1. H-01: replace the auditor bash denylist with an allowlist/default-`ask` and deny `gh`, git writes, docker, psql, installers and network clients. Keep `edit: deny`.

Priority 2:
2. M-01: add the untrusted-content/no-egress rule to every agent prompt (and restrict egress technically).
3. M-02: change `security-lead` to `mode: subagent` (or document the manual switch and fix `tech-lead.md`/protocol).

Priority 3:
4. L-01: deny force-push and history rewrite for `qa-engineer`.
5. L-02: constrain the Security Lead's write scope.

Housekeeping:
6. I-01: rebase/split the unrelated web diff.
7. I-02: fix BOM/newlines.

## 7. Gate decision

**BLOCK** - one unresolved High finding (H-01). Per the gate rules, a High finding blocks until it is fixed or explicitly accepted in writing. If the owner accepts H-01 as a documented risk and it is reclassified to Medium, the gate becomes **CONDITIONAL** on M-01 and M-02 (fix or written acceptance).

## 8. What was lost / unverified

- No specialist auditor was delegated (time-boxed config/docs review). Cross-checks that a delegated run could add: an independent re-read of the permission matrix by the Infra/Secrets auditor and a dynamic proof by the Pentest Verifier. The permission findings above rest on the resolved configuration output, not on a live exploit run.
- Exact opencode glob-matching semantics were not verified offline; the finding does not depend on them.
- Whether `edit: deny` also covers the `write` tool was not independently verified; bash writes bypass it in any case.
- No live agent was induced with injected content; the prompt-injection finding is a design analysis, not a demonstrated exploit.
- The unrelated web changes were not re-reviewed here; they are covered by the PR #50 report.
