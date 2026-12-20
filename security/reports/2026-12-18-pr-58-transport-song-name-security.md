# Security Review - PR 58: show the song name in the playback transport

- Date: 2026-12-18
- Reviewer: Security Lead
- Repository: C4mps41205/stem-vs-studio
- PR: #58 `feat(web): show the song name in the playback transport`
- Base: `main` - Head: `feature/issue-54-transport-song-name` (commit `9d4f2c0`)
- Linked issue: #54
- Scope: 1 file, 1 insertion / 1 deletion - `apps/web/src/views/ProjectWorkspaceView.vue`
- Environment analyzed: isolated worktree `review-pr-58`, detached at the PR head. Static review only (see Coverage checklist for limitations).
- Gate decision: **PASS**

## 1. Change summary

`ProjectWorkspaceView.vue:904` changes the `trackLabel` passed to `PlaybackTransport`:

```diff
-      :track-label="selectedTrack?.name ?? 'No track selected'"
+      :track-label="project?.name || 'Untitled'"
```

The transport caption (`Now focused`) is unchanged. The displayed value is now the user-controlled project (song) name instead of the selected track name.

## 2. Threat model (proportionate to a one-line UI label change)

Assets
- Project name metadata (low sensitivity, owner-visible only).
- Rendered UI integrity (the label text node).
- User session and credentials (not touched by this change).

Actors
- Authenticated project owner (the only user who can read the project).
- A malicious or accidental project name value (stored through the normal create-project flow).
- Compromised dependency (no dependency or build change in this PR).

Trust boundaries
- API response (server-controlled JSON, name originated from user input) -> Vue client rendering.
- The `trackLabel` prop -> `PlaybackTransport` template.

Entry points
- `ProjectWorkspaceView.vue:904` (`project?.name`) -> `PlaybackTransport.vue:111` (`{{ trackLabel }}`).

STRIDE summary
- Spoofing: a crafted Unicode name could visually spoof the label (see SEC-58-02, Info).
- Tampering: none - display-only, no state mutation.
- Repudiation: not applicable.
- Information disclosure: no new data - the same name is already rendered in this view at `ProjectWorkspaceView.vue:660`, and the API enforces per-user ownership.
- Denial of service: no - name is capped at 120 chars and the element uses `truncate`.
- Elevation of privilege: none - the value reaches only a text interpolation; there is no `v-html`, attribute sink, URL sink, or event handler.

## 3. Specialists involved

The security team was executed inline by the Security Lead because subagent delegation tooling is not available in this session. Applicable disciplines: Web Client (primary), AppSec (rendering sink review), Data Security (tenant isolation / data exposure delta). Auth, Dependency and Infra/Secrets auditors were scoped out: the PR touches no auth logic, dependencies, configuration, CI or infrastructure. Pentest verification was not possible (no installed dependencies or running environment in the isolated worktree); the change is a pure text-interpolation rendering, which is fully analyzable statically.

## 4. Findings table

| ID | Severity | Title | File |
|----|----------|-------|------|
| SEC-58-01 | Info | No regression test asserting text-only rendering of the user-controlled track label | apps/web/src/components/workspace/PlaybackTransport.test.ts |
| SEC-58-02 | Info | Unicode control/bidi characters are not stripped from project names | apps/api/src/modules/projects/projects.schemas.ts:16 |

No Critical, High, Medium or Low findings.

## 5. Detailed findings

### SEC-58-01 - No regression test asserting text-only rendering of the user-controlled track label

- Severity: Info
- CVSS: N/A (hardening / test gap, no current vulnerability)
- Confidence: High
- CWE: CWE-79 (potential only - not present in the code as written)
- Location: `apps/web/src/components/workspace/PlaybackTransport.vue:111`, `apps/web/src/components/workspace/PlaybackTransport.test.ts`
- Description: The project name is user-controlled and is now passed into the transport. It is currently rendered safely with Vue text interpolation (`{{ trackLabel }}`). There is no test that locks this behavior in, so a future refactor to `v-html` would silently introduce XSS with no failing test.
- Evidence:
  - `PlaybackTransport.vue:111`: `<span class="block truncate font-semibold text-primary">{{ trackLabel }}</span>` (text interpolation, no `v-html`).
  - Repository-wide search of `apps/web/src` for `v-html|innerHTML|dangerously|insertAdjacentHTML` returned no matches.
  - `PlaybackTransport.test.ts` covers playback/seek/error behavior and disabled seeking, but has no assertion about `trackLabel`.
- Impact: None today. It becomes relevant only if a future change switches the rendering sink.
- Reproduction: Not applicable (no vulnerability). A payload such as `<img src=x onerror=alert(1)>` stored as the project name would be displayed as literal text by the current template.
- Remediation: Add a unit test that mounts `PlaybackTransport` with `trackLabel: '<img src=x onerror=alert(1)>'` and asserts the rendered text equals the payload and that no `img` element exists in the wrapper.
- References: OWASP ASVS V5 (Output encoding), Vue documentation on text interpolation vs `v-html`.

### SEC-58-02 - Unicode control/bidi characters are not stripped from project names

- Severity: Info
- CVSS: N/A (owner-only display; would become Low if project names are ever shown cross-user or in shared artifacts)
- Confidence: Medium (data-dependent)
- CWE: CWE-116 (improper output encoding), CWE-1007 (insufficient visual distinction of homoglyphs)
- Location: `apps/api/src/modules/projects/projects.schemas.ts:16`, displayed at `apps/web/src/components/workspace/PlaybackTransport.vue:111` and `apps/web/src/views/ProjectWorkspaceView.vue:660`
- Description: Project names are validated only with `z.string().trim().min(1).max(120)`. C0/C1 control characters and bidirectional override characters (e.g. U+202E) are accepted. They are rendered as text (no XSS), but can visually reorder or mask the label.
- Evidence:
  - `projects.schemas.ts:16`: `name: z.string().trim().min(1).max(120),`
  - `projects.service.ts:129-136`: `findOwnedProject` filters by `id=$1 AND user_id=$2`, so the name is only ever returned to its owner.
  - `PlaybackTransport.vue:111`: the value is rendered in a `truncate` span; the caption is a separate block element (`:112`), which limits visual spill-over.
- Impact: Cosmetic spoofing inside the owner's own workspace; no cross-tenant exposure and no script execution.
- Reproduction: Create a project whose name contains `\u202E` (right-to-left override) and observe the reversed display in the transport label. Requires an authenticated account and a deliberate name.
- Remediation: Normalize the name at the API boundary, e.g. `z.string().trim().min(1).max(120).transform(v => v.replace(/[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").normalize("NFC"))`, or strip the same classes before display in the client. Add a validation test with a bidi payload.
- References: OWASP ASVS V5, Unicode TR36 (security considerations).

## 6. Positive observations (no action)

- Rendering is a Vue text interpolation, not `v-html`; the value is not used in any HTML attribute, URL or event handler.
- No new data is fetched or displayed: the same `project.name` is already shown in the workspace header (`ProjectWorkspaceView.vue:660`).
- The API enforces ownership on read (`projects.service.ts:129-136`, 404 at line 251) and the web client uses the authenticated request helper (`apps/web/src/services/projects.ts:79`), so there is no tenant-isolation or data-exposure change.
- The `|| 'Untitled'` fallback cannot produce an empty label; the API rejects empty names after trimming.

## 7. Coverage checklist

- [x] Output sink: text interpolation at `PlaybackTransport.vue:111`; no `v-html`/`innerHTML` anywhere in `apps/web/src` (grep).
- [x] Attribute/URL/event-handler sinks: `trackLabel` is used only as a text node.
- [x] Data source and authorization: `getProjectDetails` -> `authenticatedRequest` (`projects.ts:79`); server-side ownership filter (`projects.service.ts:129-136`).
- [x] Data exposure delta: none - name already displayed at `ProjectWorkspaceView.vue:660`.
- [x] Input validation: `projects.schemas.ts:16` (trim, 1-120 chars).
- [x] XSS reasoning: markup payloads render as literal text under Vue interpolation.
- [ ] Dynamic verification (pentest-verifier): not performed - the isolated worktree has no installed dependencies or running web/API environment, and installing/running them was out of scope for a one-line display change. What is lost: runtime confirmation only; the sink is statically unambiguous.
- [ ] Dependency audit: not applicable - no dependency or lockfile changes.
- [ ] Infra/secrets audit: not applicable - no configuration, CI or container changes.
- [ ] Auth audit: not applicable - no authentication, session or token code touched.

## 8. Tools and versions

- git 2.45.1.windows.1
- gh 2.108.0
- Static inspection: repository grep/read of the PR head worktree
- No SAST/DAST tooling was executed (no dependency installation in the isolated worktree).

## 9. Remediation plan

| Priority | Finding | Action | Owner |
|----------|---------|--------|-------|
| P3 | SEC-58-01 | Add a rendering test with a markup payload for `trackLabel` | Frontend developer |
| P3 | SEC-58-02 | Strip control/bidi characters from project names (API) and add a validation test | Backend developer |

Both items are non-blocking hardening; neither needs a retest to open the gate.

## 10. Gate decision

**PASS** - No Critical, High or Medium findings are unresolved. Only two Info-level hardening items remain, and the coverage checklist has no unexplained gaps beyond the noted dynamic-verification limitation (acceptable for a text-interpolation-only change).

The Security Lead does not approve or merge this PR; the QA gate owns the merge decision.

## 11. Pending items

- Dynamic verification was not executed; a local runtime check is optional and adds no expected security signal for this change.
- Optional hardening follow-ups SEC-58-01 and SEC-58-02 (may be tracked separately).
