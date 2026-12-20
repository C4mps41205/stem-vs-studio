# Security Review - PR 59: add key detection and real pitch shifting

- Date: 2026-12-18
- Reviewer: Security Lead
- Repository: C4mps41205/stem-vs-studio
- PR: #59 `feat(web): add key detection and real pitch shifting`
- Base: `main` - Head: `feature/issue-53-pitch-shift` (commit `eda4b87`)
- Linked issue: #53
- Scope: 9 files, +948 / -10 - all in `apps/web` (dependency + lockfile, `key-detection.ts` + test, `pitch-shift.ts` + test, `PlaybackTransport.vue` + test, `ProjectWorkspaceView.vue`)
- Environment analyzed: isolated worktree `review-pr-59`, detached at the PR head. Dependencies installed with `npm ci`; unit tests and production build executed (see section 9). No browser runtime available for AudioWorklet dynamic verification.
- Gate decision: **PASS**

## 1. Change summary

1. **New dependency** `@soundtouchjs/audio-worklet` 2.1.1 (claimed MPL-2.0), which pulls `@soundtouchjs/core`, `@soundtouchjs/worklet-base` and `@soundtouchjs/interpolation-strategy-lanczos`, all 2.1.1.
2. **Key detection** (`key-detection.ts`): decodes the source audio with an `OfflineAudioContext`, runs a radix-2 FFT with a Hann window, accumulates a 12-bin chroma vector and correlates it against the Krumhansl-Kessler major/minor profiles; falls back to `C` on any failure.
3. **Pitch shifting** (`pitch-shift.ts`): a controller that creates one shared `AudioContext`, one shared `SoundTouchNode` worklet (loaded from a Vite `?url` asset), and routes each track's `MediaElementAudioSourceNode` either directly to the destination (offset 0) or through the shared worklet; context resumed on user gesture, suspended on pause, disposed on unmount.
4. **UI wiring** (`ProjectWorkspaceView.vue`, `PlaybackTransport.vue`): the transport key label becomes a reset button; pitch is clamped to -12..+12; the detected source key is shown transposed.

## 2. Threat model

### Assets
- User audio (source file, stems) and its signed media URLs.
- The browser session and any credentials available to the app origin.
- Integrity of the rendered workspace UI (key label, transport controls).
- Execution integrity of the AudioWorklet render-thread scope (third-party processor code runs there).
- Build/release integrity of the dependency tree.

### Actors
- Authenticated project owner (the only user who can load the project; API enforces ownership).
- Malicious or malformed audio content (crafted media file uploaded by the owner).
- Compromised or malicious npm dependency / registry account.
- Browser audio decoder (vendor-maintained; out of app control).
- Another tenant: not reachable from this client path (signed URLs are per-user, fetched with `credentials: "omit"`).

### Trust boundaries
- API/storage response -> client (`getFileMediaUrl`, signed URL fetch).
- npm registry -> lockfile -> build output (supply chain).
- Bundled worklet asset -> `AudioWorkletGlobalScope` (separate global scope, no DOM/network by spec).
- Main thread <-> render thread (MessagePort only).
- User audio `ArrayBuffer` -> `decodeAudioData` (browser decoder boundary).
- Untrusted audio samples -> DSP math in `key-detection.ts` / SoundTouch processor.

### Entry points
- `preloadAudio` fetch of the media URL (`ProjectWorkspaceView.vue:269-277`).
- `detectKey(await blob.arrayBuffer())` (`ProjectWorkspaceView.vue:281`, `key-detection.ts:237-267`).
- `createMediaElementSource` / `attach` (`pitch-shift.ts:146-171`).
- `SoundTouchNode.register(context, processorUrl)` -> `audioWorklet.addModule` (`pitch-shift.ts:44-50`).
- DSP processing of samples (`fftInPlace`, chroma, correlation; worklet processor).
- Key label rendering (`PlaybackTransport.vue:184-192`).

### STRIDE summary
- **Spoofing:** key label is derived from a fixed 12-name table plus an integer offset; no user-controlled string reaches it (`key-detection.ts:1`, `:225-230`). No new auth surface.
- **Tampering:** lockfile integrity hashes verified by `npm ci`; no install scripts in the four new packages. DSP operates on local copies; no server state touched.
- **Repudiation:** not applicable - client-only analysis, no new persisted state.
- **Information disclosure:** audio never leaves the browser; the blob is fetched with `credentials: "omit"` and analyzed locally. No telemetry, storage or network API in the shipped dependency code (grep evidence in section 7).
- **Denial of service:** full-file decode before the 90 s analysis cap (SEC-59-01); dispose/load race (SEC-59-03).
- **Elevation of privilege:** worklet code executes in the AudioWorklet scope; the shipped processor was inspected and contains no dynamic code or I/O APIs. No DOM access from that scope by design.

## 3. Specialists involved

Subagent delegation tooling is not available in this session, so the security team was executed inline by the Security Lead. Disciplines covered: Dependency/Supply chain (primary), Web Client (primary), AppSec, Data Security, Infra/Secrets (scoped: no config/CI/container changes in the diff), Auth (scoped: no auth/session/token code touched). Pentest verification was partial: `npm ci`, unit tests and a production build were run in the worktree; a real-browser AudioWorklet run was not possible (see coverage checklist).

## 4. Dependency verdict

| Claim | Verified | Evidence |
|---|---|---|
| `@soundtouchjs/audio-worklet` 2.1.1 installed | Yes | `node_modules/@soundtouchjs/audio-worklet/package.json` -> `"version": "2.1.1"` after `npm ci` |
| It is the latest version | Yes | `npm view @soundtouchjs/audio-worklet version dist-tags` -> `2.1.1`, `latest: 2.1.1` |
| License MPL-2.0 | Yes | `package.json` `"license": "MPL-2.0"` for all four packages; `LICENSE` file starts "Mozilla Public License Version 2.0" |
| Lockfile integrity | Yes | `npm ci` succeeded against the `integrity` hashes in `package-lock.json` |
| Install scripts | None | No `preinstall`/`install`/`postinstall` scripts in any of the four packages |
| Known advisories / CVEs | None for these packages | `npm audit` -> 0 findings referencing `@soundtouchjs/*`; Snyk/npm.io report no direct vulnerabilities for 2.1.1 |

`npm audit` on the PR head reports 7 **moderate**, 0 high, 0 critical. All seven are pre-existing dev-toolchain findings (`vue-tsc` -> `@vue/language-core` -> `minimatch`; `@vue/test-utils` -> `js-beautify` -> `glob`/`editorconfig`/`minimatch`) and are unrelated to this PR: the lockfile diff adds only the four `@soundtouchjs` entries (evidence: `git diff HEAD~1..HEAD -- apps/web/package-lock.json`). They ship nothing to production and are not introduced or worsened here.

The historical SoundTouch CVEs (CVE-2018-1000223, CVE-2018-17097) concern the native C++ WAV header parser; they do not apply to this JS worklet path, where container decoding is done by the browser's `decodeAudioData` and the package only processes already-decoded PCM. No CVE is attributed to `@soundtouchjs/audio-worklet` 2.1.1.

## 5. Findings table

| ID | Severity | Title | File |
|----|----------|-------|------|
| SEC-59-01 | Low | Full-file audio decode before the 90 s analysis cap can exhaust client memory | apps/web/src/services/key-detection.ts:242-249 |
| SEC-59-02 | Low | MPL-2.0 notices stripped from the bundled worklet; no third-party notices file | apps/web/src/services/pitch-shift.ts:1 (bundle output) |
| SEC-59-03 | Info | Dispose race: in-flight worklet load can bind a node to a closed context | apps/web/src/services/pitch-shift.ts:84-104, 200-208 |
| SEC-59-04 | Info | Caret range on the new dependency; only the lockfile pins the audited version | apps/web/package.json:25 |
| SEC-59-05 | Info | No CSP in the web app; AudioWorklet will need a script-src allowance, and CSP cannot fully constrain worklet code | apps/web/vite.config.ts, apps/web/src/services/pitch-shift.ts:44-50 |
| SEC-59-06 | Info | `createMediaElementSource` failure is swallowed silently (silent audio loss, no telemetry) | apps/web/src/services/pitch-shift.ts:156-163 |

No Critical, High or Medium findings.

## 6. Detailed findings

### SEC-59-01 - Full-file audio decode before the 90 s analysis cap can exhaust client memory

- Severity: Low
- CVSS: `CVSS:3.1/AV:L/AC:L/PR:L/UI:R/S:U/C:N/I:N/A:L` (2.8)
- Confidence: High
- CWE: CWE-400 (uncontrolled resource consumption), CWE-770 (allocation without limits)
- Location: `apps/web/src/services/key-detection.ts:242-249`, called from `apps/web/src/views/ProjectWorkspaceView.vue:279-287` and `:315`
- Description: `detectKey` calls `decodeAudioData(audioData)` on the entire source file and only afterwards caps analysis to the first 90 seconds (`frameCount = Math.min(buffer.length, sampleRate * 90)`). Decoding produces full-length float PCM in memory before the cap applies: a long upload (upload limit is 100 MB per project context) can decode to multiple gigabytes and crash the tab on memory-constrained devices. The blob is also decoded even if the user switched project meanwhile - the version check at `ProjectWorkspaceView.vue:282` discards the result but cannot cancel the decode.
- Evidence:
  - `key-detection.ts:244`: `const buffer = await context.decodeAudioData(audioData);`
  - `key-detection.ts:246-249`: the 90 s cap is applied to `frameCount` after decoding.
  - `ProjectWorkspaceView.vue:281`: `detectKey(await blob.arrayBuffer())` - whole blob materialized.
  - `ProjectWorkspaceView.vue:315`: `void detectOriginalKey(preloaded.blob, version)` - fire-and-forget, no cancellation.
- Impact: Self-inflicted client-side denial of service (the audio belongs to the user's own project); no server impact, no cross-user exposure. Severity is Low for that reason.
- Reproduction: Open a project whose source audio is a long (>1 h) file on a low-memory device; observe tab memory growth and possible crash on load.
- Remediation: Gate detection by `blob.size` (e.g. skip analysis above ~20-30 MB) or add a cancellation flag checked before decoding; consider a lower `sampleRate` for the `OfflineAudioContext`. A size cap is the cheapest effective fix.
- References: OWASP ASVS V5 (resource limits), Web Audio `decodeAudioData` semantics.

### SEC-59-02 - MPL-2.0 notices stripped from the bundled worklet; no third-party notices file

- Severity: Low
- CVSS: N/A (license compliance, not a technical vulnerability)
- Confidence: High
- CWE: N/A (legal/compliance)
- Location: production build output of `apps/web` (`dist/assets/soundtouch-processor-*.js`, `dist/assets/index-*.js`); import at `apps/web/src/services/pitch-shift.ts:1`
- Description: The four `@soundtouchjs` packages are MPL-2.0. The production build minifies the covered code and strips the MPL headers (verified: zero "Mozilla"/"MPL-2.0" references in any built JS asset), and the repository has no `LICENSE`, `NOTICE` or third-party notices file. MPL-2.0 section 3.1 requires notifying recipients that the covered source is governed by the license and keeping notices; distributing the minified covered code without the license notice and source availability is a compliance gap.
- Evidence:
  - `node_modules/@soundtouchjs/audio-worklet/LICENSE`: "Mozilla Public License Version 2.0".
  - Built assets: `soundtouch-processor-BKTidsbT.js`, `index-BGWwJ40c.js`, `.dist-gofG5xOQ.js` -> 0 license references each.
  - Repo-wide search for `LICENSE`/`NOTICE`/`THIRD-PARTY` outside `node_modules`/`dist`: no matches.
- Impact: Legal/release-compliance risk on distribution. Not a runtime security issue; the code is unmodified upstream.
- Reproduction: `npm run build`, then grep the emitted assets for `Mozilla` - no match.
- Remediation: Add a `THIRD-PARTY-NOTICES.md` that includes the MPL-2.0 text and the four package names/versions, and link it from the app or distribution docs. Keep upstream source availability in mind (unmodified npm tarballs are published under MPL-2.0).
- References: MPL-2.0 sections 3.1-3.2, SPDX `MPL-2.0`.

### SEC-59-03 - Dispose race: in-flight worklet load can bind a node to a closed context

- Severity: Info
- CVSS: N/A
- Confidence: Medium
- CWE: CWE-362 (race condition), CWE-404 (improper resource shutdown)
- Location: `apps/web/src/services/pitch-shift.ts:84-104`, `:200-208`
- Description: `ensureWorklet` awaits the dynamic import and `addModule`; if `dispose()` runs while that promise is in flight (unmount immediately after changing pitch), the promise later assigns `worklet = node` (line 95) connected to the now-closed context. The node/MessagePort is retained by the controller closure until GC. A `connect` on a closed context could also reject and produce an unhandled rejection from the `void setSemitones(...)` call site (`ProjectWorkspaceView.vue:593`).
- Evidence:
  - `pitch-shift.ts:89-101`: asynchronous loader without a cancellation token.
  - `pitch-shift.ts:95`: `worklet = node;` after the awaits.
  - `pitch-shift.ts:200-208`: `dispose()` clears `worklet`/`context` but does not invalidate the in-flight promise.
- Impact: Negligible - the view is unmounting, the orphaned node is unreferenced after GC and never reconnected. No data exposure.
- Remediation: Add a generation counter (`const generation = ++disposeGeneration`) captured by the loader and discard the node if it changed, or check `context` identity after the await.

### SEC-59-04 - Caret range on the new dependency

- Severity: Info
- CVSS: N/A
- Confidence: High
- CWE: CWE-1357 (reliance on insufficiently trustworthy component) - hardening only
- Location: `apps/web/package.json:25`
- Description: The dependency is declared as `^2.1.1`. The lockfile pins 2.1.1, which is what was audited, but a future `npm install` in a range-respecting context could pull a later 2.x minor that has not been reviewed. The published package has a low download count and a single maintainer, so a compromise of that account would propagate through a minor bump.
- Evidence: `apps/web/package.json:25`: `"@soundtouchjs/audio-worklet": "^2.1.1",`; lockfile resolves exactly 2.1.1.
- Impact: Standard npm supply-chain exposure; no current vulnerability.
- Remediation: Install exact (`"2.1.1"`) or rely on lockfile-enforced CI installs (`npm ci`) plus review of dependency bumps. Keep `npm audit` in CI.

### SEC-59-05 - No CSP in the web app; AudioWorklet will need a script-src allowance, and CSP cannot fully constrain worklet code

- Severity: Info
- CVSS: N/A
- Confidence: High
- CWE: CWE-693 (protection mechanism not applied)
- Location: `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/src/services/pitch-shift.ts:44-50`
- Description: The repository defines no Content-Security-Policy. The worklet is loaded from a same-origin Vite-emitted asset (`/assets/soundtouch-processor-*.js`), which is the correct pattern (no blob/eval URL). When a CSP is introduced it must allow that asset for the worklet (`script-src`/`worker-src`, `'self'`), and note that browser-level issues such as CVE-2026-6774 (Firefox AudioWorklet executing dynamic code without `unsafe-eval`) mean CSP alone cannot constrain code running in the worklet scope - supply-chain controls (pinning, audit, code inspection) remain the primary mitigation.
- Evidence:
  - Repo-wide grep for `Content-Security-Policy|script-src|worker-src`: no matches.
  - `pitch-shift.ts:1`: `import processorUrl from "@soundtouchjs/audio-worklet/processor?url";` - Vite emits a same-origin asset (build output `/assets/soundtouch-processor-BKTidsbT.js`).
- Impact: No current regression; forward-looking hardening.
- Remediation: When adding CSP, include `script-src 'self'` (plus `worker-src 'self'` where applicable) and verify the worklet asset loads. Keep the dependency pinned and audited.

### SEC-59-06 - `createMediaElementSource` failure is swallowed silently

- Severity: Info
- CVSS: N/A
- Confidence: High
- CWE: CWE-391 (unchecked error condition) - robustness
- Location: `apps/web/src/services/pitch-shift.ts:156-163`
- Description: If `createMediaElementSource` throws (an element can only ever have one source node; e.g. after an HMR remount or if the element was already bound to another context), the catch returns silently. The track then produces no audio with no user feedback or telemetry.
- Evidence: `pitch-shift.ts:156-162`:
  ```ts
  let source = sourceByElement.get(element);
  if (!source) {
    try {
      source = current.createMediaElementSource(element);
    } catch {
      return;
    }
    sourceByElement.set(element, source);
  }
  ```
- Impact: Functional failure only; no security impact.
- Remediation: Surface the failure (console diagnostic or a track `mediaError`) instead of an empty catch.

## 7. Positive observations (no action)

- **No XSS sinks:** repo-wide grep of `apps/web/src` for `v-html|innerHTML|insertAdjacentHTML|dangerously` returns no matches. The key label is built from a fixed pitch-class table and an integer offset (`key-detection.ts:1`, `:225-230`), never from user text.
- **Credentials hygiene:** the media fetch uses `credentials: "omit"` (`ProjectWorkspaceView.vue:271`); no token storage or credential handling is added.
- **Same-origin worklet:** `addModule` receives a Vite-emitted same-origin asset URL (`/assets/soundtouch-processor-*.js`), not a blob or remote URL (`pitch-shift.ts:1`, `:44-50`; build output).
- **Supply chain:** 4 new packages only, all MPL-2.0, integrity-pinned, no install scripts; shipped JS contains no `eval`, `new Function`, `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `localStorage`, `document.cookie`, `sendBeacon` or `child_process` (grep over `node_modules/@soundtouchjs/*/.dist/*.js` - no matches).
- **Data stays local:** key detection and pitch shifting run entirely in the browser; no audio is uploaded or persisted by this change.
- **Metronome bypass verified:** the metronome `WorkspaceTrack` has `fileId: null` and `mediaUrl: null` (`ProjectWorkspaceView.vue:413-426`), so no `<audio>` element is rendered for it (`AudioTrackRow.vue:216-229`) and it never reaches `pitchShift.attach`; the click keeps its own `AudioContext`.
- **Lifecycle hygiene:** detach on element removal (`setAudioElement` forwards `null`, `ProjectWorkspaceView.vue:458-461`), stale-result guard for key detection (`:282`), context close on unmount (`:680`), suspend on pause both directly and via the `isPlaying` watcher (`:605-607`, `:662-664`), and object URLs revoked on replacement/staleness/unmount (`:256-267`, `:306-313`).
- **Tests and build:** 68/68 unit tests pass (12 files); `vue-tsc -b && vite build` succeeds and emits the worklet asset.

## 8. Coverage checklist

- [x] Dependency identity, version, license, lockfile integrity, install scripts, shipped-code inspection, `npm audit`, external advisory lookup.
- [x] Supply chain: diff of `package-lock.json` contains only the four expected packages.
- [x] Web client: XSS sinks, URL/attribute sinks, token storage delta (none), CSP presence.
- [x] AppSec: user audio handling, object URL lifecycle, memory limits, async races, dispose paths, error swallowing.
- [x] Data security: no new persistence, no network egress of audio, tenant isolation unchanged (signed URLs fetched with omitted credentials).
- [x] Auth: no authentication, session, token or 2FA code touched by the diff.
- [x] Infra/secrets: no secrets in the diff (grep for password/secret/token/key material - no matches); no CI, container or configuration changes.
- [x] Dynamic: `npm ci`, `npm test`, `npm run build` executed in the isolated worktree.
- [ ] Dynamic AudioWorklet verification in a real browser (worklet load, routing, audible pitch change): not performed - no browser runtime is available in this session. What is lost: runtime confirmation of the worklet graph; the asset emission, same-origin URL and controller logic are verified statically and by unit tests with fakes.

## 9. Tools and versions

- Node.js v22.17.0, npm 10.9.2
- Vite 8.4.4, Vitest 5.1.2 (from build/test output), vue-tsc (project devDependency)
- PowerShell 5.1 on Windows; git worktree at `eda4b87`
- Static inspection: repository grep/read of the PR head worktree
- Advisory sources: `npm audit` (npm advisory database), Snyk public package page, npm.io package page

## 10. Remediation plan

| Priority | Finding | Action | Owner |
|----------|---------|--------|-------|
| P3 | SEC-59-01 | Size-gate or cancel key detection before decoding | Frontend developer |
| P3 | SEC-59-02 | Add THIRD-PARTY-NOTICES with MPL-2.0 text and package list | Tech lead / Documentation |
| P4 | SEC-59-03 | Add a generation guard to the async worklet loader | Frontend developer |
| P4 | SEC-59-04 | Consider exact version pin; keep lockfile-enforced installs | Tech lead |
| P4 | SEC-59-05 | Include the worklet asset in CSP when one is added | DevOps |
| P4 | SEC-59-06 | Log or surface `createMediaElementSource` failures | Frontend developer |

All items are non-blocking hardening; none requires a retest to open the gate.

## 11. Gate decision

**PASS** - No Critical, High or Medium findings. The only findings are two Low (client memory cap, MPL notice compliance) and four Info items; the dependency is verified (2.1.1, MPL-2.0, no known advisories, integrity-checked) and the coverage checklist has no unexplained gaps beyond the noted absence of a real-browser AudioWorklet run.

The Security Lead does not approve or merge this PR; the QA gate owns the merge decision.

## 12. Pending items

- Real-browser AudioWorklet verification (optional; no expected security signal, only runtime confirmation).
- Optional hardening follow-ups SEC-59-01 to SEC-59-06 (may be tracked separately).
