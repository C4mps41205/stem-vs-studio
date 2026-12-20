# Security Review - PR #94 - Workspace split (M0-7 / issue #83)

- Date: 2026-12-20
- Reviewer: Security Lead
- Repository: C4mps41205/stem-vs-studio
- PR: #94 "refactor(web): split ProjectWorkspaceView into composables and workspace components"
- Base: `m0/cleanup-foundation`  -  Head: `0c560e3`
- Scope: full PR diff (client trust boundary), 10 files, +1444 / -969
- Environment for dynamic checks: local working tree (branch `refactor/issue-83-split-workspace`)

## Gate decision: PASS

No Critical, High or Medium findings. No unresolved security-relevant behavior change was found.
Only informational observations remain (see IO-1, IO-2).

## Threat model summary (client trust boundary)

Assets: signed media URLs, audio blobs / object URLs, recorded-audio uploads, session state held by
`services/api`, project and job metadata.
Actors: anonymous visitor, authenticated user, other tenant (server-enforced), malicious audio
file / metadata, compromised dependency.
Trust boundaries: browser -> API (`services/api`, unchanged), browser -> storage signed URL
(`fetch` with `credentials: "omit"`), microphone -> recorder -> `saveRecording`, DOM rendering of
server-provided strings.
STRIDE focus for a move-only refactor: Tampering (a guard silently dropped), Information disclosure
(a URL / error detail leaked, a credential attached), Elevation/Repudiation (abort/version guard
removed so a stale request writes state).

## Specialists

The specialist subagent tools (appsec / auth / dependency / infra-secrets / data / web-client /
pentest-verifier) were not available as callable tools in this session. What was lost: no independent
second-pass review by separate agents. What was done instead: the Security Lead performed the
web-client trust-boundary review directly against the base version, plus local dynamic checks
(`vitest` and `vue-tsc`) as verification evidence. Dependency, infra and data surfaces are not touched
by this PR (see coverage checklist), so no specialist coverage is missing on those surfaces.

## Method

1. Extracted the base `ProjectWorkspaceView.vue` (1316 lines) and read every new file.
2. Line-by-line semantic comparison of each security-relevant routine between base and head.
3. Extracted all 173 named declarations/identifiers from the base file and confirmed each still
   exists in the new files (only the local variable `currentProject` was renamed to
   `currentProjectId`; no behavior lost).
4. Diff-wide pattern search for `v-html`, `innerHTML`, `eval`, `new Function`, `document.write`,
   `localStorage`, `fetch`, `credentials`, origins, tokens, secrets.
5. Ran the web test suite and the type checker locally.

## Findings

No Critical / High / Medium / Low findings.

### Informational observations

- IO-1 (Info) - `useWorkspaceMedia.retryTrack` now captures `version` before the `await nextTick()`,
  whereas the base code read the live `requestVersion` after it. If a project reload interleaves,
  the new code uses a stale version and `loadTrackMedia`'s `stillCurrent()` guard makes it bail out.
  This is more conservative (no stale write), not a regression.
- IO-2 (Info) - `.prettierrc.json` adds `"endOfLine": "auto"`. Formatting-only, no security impact;
  it preserves per-file line endings.

## Security-relevant behavior verification (base -> head)

| # | Control | Base | Head | Result |
|---|---------|------|------|--------|
| 1 | Audio preload `fetch(..., { credentials: "omit", signal })` | view L392 | `useWorkspaceMedia` L20 | Identical - no cookies/auth attached to signed URL |
| 2 | Object URL creation / map | view L400-401, L436-438 | `useWorkspaceMedia` L29, L87-89 | Identical |
| 3 | Object URL revocation on stale load | view L432-434 | `useWorkspaceMedia` L83-85 | Identical (`revokeObjectURL(playableUrl)` before return) |
| 4 | Object URL revocation on retry / delete / reload / unmount | view L324, L330-331, L918, L933 | `useWorkspaceMedia` L44, L50; `useWorkspaceRecording` L133; view L231, L397 | Preserved on all paths |
| 5 | Abort + version guard (`stillCurrent`) | view L425 | `useWorkspaceMedia` L76 | Identical |
| 6 | Key-detection version guards | view L408, L410 | `useWorkspaceMedia` L59, L61 | Identical |
| 7 | Concurrency worker guard | view L476 | `useWorkspaceMedia` L127 | Identical |
| 8 | `loadProject` abort/version checks (4 sites) | view L515, L544, L548, L586 | view L243, L272, L276, L314 | Identical |
| 9 | Unmount: bump version + abort controller | view L927-928 | view L393-394 | Identical |
| 10 | Unmount: dispose order (record, timeline, persistence, object URLs, playback) | view L925-936 | view L391-399 + `disposePlayback`/`disposeTimeline` | Same operations |
| 11 | Recording upload `saveRecording(projectId, { blob, startOffsetMs })` + `projectId` type check | view L856-861 | `useWorkspaceRecording` L71-76 | Identical |
| 12 | Recorded-track delete confirm + `releaseObjectUrl` | view L913-919 | `useWorkspaceRecording` L129-134 | Identical |
| 13 | Mic-device enumeration / recording session wiring | view L843-900 | `useWorkspaceRecording` L58-115 | Identical |
| 14 | Playhead / metronome / pitch-shift lifecycle and disposal | view L756-825, L931-935 | `useWorkspacePlayback` | Identical |
| 15 | Playback-preferences persistence debounce + in-flight resave | view L334-384 | `usePlaybackPreferences` | Identical |
| 16 | localStorage keys (`svs.gridUnit`, `svs.snap`) - non-sensitive prefs | view L107-143 | `useTimelineGrid` L6-52 | Same keys, no new data |
| 17 | Template DOM/aria markup and all 19 `AudioTrackRow` event wirings | view L939-1316 | `WorkspaceToolbar`, `WorkspaceTimelinePanel`, view | Preserved (structure, roles, labels, handlers) |
| 18 | `v-html` / `innerHTML` / `eval` / `new Function` | none | none | No new sink introduced |
| 19 | Error rendering | `errorMessage()` in notices | `errorMessage()` in notices | Same; no stack traces or raw objects shown |
| 20 | New network origins / endpoints | - | none | `services/*` untouched; no new host |

## Coverage checklist

- [x] XSS / template injection: no `v-html`, `innerHTML`, `eval`, `new Function`, `document.write` introduced (diff-wide search).
- [x] Signed media URL handling: unchanged (`credentials: "omit"`).
- [x] Object URL lifecycle / revocation: unchanged on every path.
- [x] Abort / request-version guards: unchanged.
- [x] Recording upload flow: unchanged; project id validated as before.
- [x] Auth token handling: not touched (`services/api`, router and stores unchanged).
- [x] DOM / aria markup: preserved; no new sink.
- [x] New network origins: none.
- [x] Sensitive data storage: none added (only grid/snap preferences).
- [x] Error detail exposure: unchanged, generic messages only.
- [x] Secrets in diff: none.
- [x] Dependencies: no dependency or lockfile changes in this PR (N/A).
- [x] Infrastructure / CI / containers: not touched (N/A).
- [x] Data model / tenant isolation: server-side, not touched (N/A).
- Unexplained gaps: none.

## Tools and versions

- git (PowerShell 5.1 shell), gh CLI (authenticated)
- Node/npm workspace `apps/web`; `vitest` 5.1.2; `vue-tsc` 2.2.12; `typescript` ~5.9.3
- Local dynamic checks (branch `refactor/issue-83-split-workspace`, head `0c560e3`):
  - `npm test` -> 25 test files, 195/195 tests passed.
  - `npx vue-tsc -b` -> exit 0.

## Remediation plan

None required. Informational observations only; no action blocks the merge.

## Pending items

- The behavior test file is unchanged, so the suite exercises the same behavior contract; no new
  security-specific test was added, which is acceptable for a move-only refactor.
- No production or non-local environment was tested (none authorized or needed).
