# Security Review - PR #57: remove projects and upload links from the shell aside

- Date: 2026-12-18
- Scope: PR #57 diff only (`gh pr view 57`), branch `feature/issue-55-remove-aside-links` -> `main`, 1 file, +1/-28
- Reviewer: Security Lead (specialist subagents were not available in this session; the single-file UI removal was fully verifiable directly)
- PR head reviewed: `6a45b9add3361e7d6ca225463fa1c568c6664d7d`
- Gate decision: **PASS**

## 1. Scope and threat model

This PR only removes navigation entries, icon-map keys and active-state branches from `apps/web/src/components/shell/AppShell.vue`. It adds no code paths.

Assets:
- The authenticated session and the identity displayed in the shell (`authState.user.email`).
- Access to authenticated views and the project/audio data behind them.
- Integrity and usability of primary navigation.
- Client bundle integrity.

Actors:
- Anonymous visitor.
- Authenticated user.
- Another tenant (server-side isolation; not reachable through this diff).
- Malicious content in audited artifacts (none introduced by this diff).
- Compromised dependency (no dependency change in this PR).

Trust boundaries and entry points crossed by this diff:
1. Static navigation config -> `vue-router` navigation (`RouterLink` `to` objects) -> route guards (`meta.requiresAuth` / `meta.guestOnly`).
2. Auth state -> DOM (email rendered through Vue text interpolation).
3. Client-side UI -> server-side authorization (client navigation is not an access-control boundary).
4. Removed hash links -> their anchor targets inside `LibraryView`.

STRIDE summary: Spoofing - no auth state or sign-out logic changed. Tampering - only static literals touched, no new input. Repudiation - n/a. Information disclosure - removal only, no data surfaced. Denial of service - remaining navigation still covers library and separation, and hash anchors still exist. Elevation of privilege - route guards unchanged; removing links can neither grant nor bypass access.

## 2. Coverage checklist

| Area | Checked | Method / evidence |
|---|---|---|
| Diff completeness | Yes | `gh pr view 57 --json files`: only `apps/web/src/components/shell/AppShell.vue`, +1/-28. `git show --stat HEAD` at PR head: same single file. No hidden changes. |
| Auth/session logic untouched | Yes | `signOut()`/`logout()` unchanged at `AppShell.vue:56-67`; the diff does not touch it. Router guard `router.beforeEach` is not in the diff (`router.ts:35-53`). |
| Route targets of remaining links exist | Yes | Named routes `library`, `separation`, `login` defined at `router.ts:23,28,29`; `project` at `router.ts:30`. |
| Auth-gated navigation not broken or bypassed | Yes | Removed links pointed to `library` hashes and `separation`; both remain in the Workspace nav (`AppShell.vue:46-47`). Guards are unchanged, and no link was an access control. |
| Hash anchors not orphaned | Yes | `LibraryView.vue` still defines `id="recent"` (line 104) and `id="all-projects"` (line 116), and still has an in-page `href="#all-projects"` (line 61). |
| No new links / URLs / input | Yes | Diff only deletes two `RouterLink`s; remaining links are static named routes (`AppShell.vue:46-47,61,63,80`). No new props, inputs or interpolations. |
| No new injection sinks | Yes | No `v-html` anywhere in `apps/web/src` (grep). Icon classes come from a static map keyed by static config (`AppShell.vue:36-50,118-122`). |
| Data exposure unchanged | Yes | `userEmail` rendering is unchanged (`AppShell.vue:30,141,154`) and uses escaped Vue interpolation. The removed links displayed no data. |
| Icon-map consistency | Yes | Remaining keys `library`/`separation` are both referenced at `AppShell.vue:46-47`; removed `fa-list`/`fa-clock-rotate-left` are referenced nowhere else in `apps/web` (grep). |
| Active-state logic | Yes (Info) | `isActive` is now plain equality (`AppShell.vue:52-54`). `ShellNavKey` still includes `"project"` and `ProjectWorkspaceView.vue:643` passes `active="project"`, which can no longer match any item -> I1 (no security impact). |
| Accessibility of remaining nav | Yes | `aria-current`, `aria-label` and `title` logic preserved (`AppShell.vue:110-116`). Removed links had visible text only. |
| Dependencies / supply chain | Yes (n/a) | No manifest, lockfile or build-config change in the PR; no new dependency surface. |
| CI | Yes | PR check `test` passed (33s), run `50330797061`, job `155257602534`. |
| Runtime browser rendering | Unverified | No browser run in this review. The change is a pure removal and CI `test` passes. |
| Local test/build rerun | Unverified | `apps/web/node_modules` is absent in the isolated worktree. The PR author reports 44 tests and a successful `vue-tsc` + Vite build; CI `test` passes. |

Input documents: `docs/ai-team-protocol.md`, `docs/data-model.md` and `docs/auth-validation.md` were read from the PR head. `.ai-team/context/project-context.md` is not present in the PR head checkout (it exists only as local context in the main working tree, untracked); it was consulted read-only.

## 3. Findings

No Critical, High, Medium or Low security findings attributable to this PR.

### I1 - `ShellNavKey` still includes `"project"` although no nav item uses it - Info
- Confidence: High
- CWE: n/a (dead code / maintainability)
- Location: `apps/web/src/components/shell/AppShell.vue:6`, `apps/web/src/views/ProjectWorkspaceView.vue:643`
- Description: After removing the Projects group, no `NavItem` has key `"project"`, so `isActive` (`AppShell.vue:52-54`) can never return true when `active="project"`. The prop value is dead. The active state only drives CSS classes and `aria-current`, so there is no security impact.
- Evidence: grep for `ShellNavKey|active="project"` at PR head returns only the type declaration (`AppShell.vue:6`), the prop declaration (`AppShell.vue:21`) and the call site (`ProjectWorkspaceView.vue:643`); no nav item uses that key (`AppShell.vue:41-50`).
- Impact: None on security. Minor dead code, which conflicts with issue #55's "no dead nav code left behind" goal.
- Reproduction: read the three locations above.
- Remediation: Optionally narrow `ShellNavKey` to `"library" | "separation"` (and drop the prop at the call site), or keep `"project"` intentionally for future project navigation.
- Status: Open (Info, non-blocking)

## 4. Positive verifications

- The diff is removal-only: no new executable code, links, inputs, event handlers or dependencies.
- No authorization logic existed in the removed code; route guards are untouched, and the removed links were convenience entries to already-reachable pages.
- The library hash anchors targeted by the removed links still exist, so no dead deep links were left behind.
- All icon-map keys that are no longer used were removed together with their only referencing nav items.
- The account menu and sign-out path are unchanged.

## 5. Tools and versions

- `gh` (PR/issue/checks/comment), `git`, ripgrep (grep tool), PowerShell 5.1 on Windows.
- Static analysis: manual diff review, `git show --stat`, targeted greps at PR head.
- No dynamic/browser test was run; no external target was touched. No local test run was possible without installed dependencies in the isolated worktree (CI covers it).

## 6. Remediation plan

| ID | Severity | Action | Priority |
|---|---|---|---|
| I1 | Info | Optional: remove the dead `"project"` value from `ShellNavKey`/call site, or document it as intentional | P4 |

## 7. Gate decision

**PASS** - no unresolved Critical/High findings (and no Medium or Low security findings); only one Info item remains. Unverified items (runtime browser rendering, local rerun) are non-security-blocking: the change is a pure removal and the PR CI `test` check passes. This review does not approve or merge the PR; the QA gate owns the merge.
