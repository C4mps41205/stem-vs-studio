# Security Gate Report - PR #73 Web Microphone Recording Engine

Date: 2026-12-19
PR: #73 (branch `feature/issue-70-recording-engine`, head `b41aa32`), issue #70
Reviewer: Security Lead - consolidated static review. No specialist subagents or dynamic pentest verification were available in this environment; the audit was performed directly by the Security Lead.

## Scope
Web-only change: `apps/web/src/services/recording.ts` (+ `recording.test.ts`). Diff `origin/main...HEAD`: 2 files, +841 lines. No UI consumer yet (#71), no network, storage, HTML surface or new dependency.

## Threat Model Summary
- Assets: live microphone audio, microphone permission/indicator state, the in-memory take (WAV `Blob`), device labels/IDs.
- Actors: the page user, caller code (future UI #71), a compromised or XSS'd page script, other local applications competing for the mic. No server participates.
- Trust boundaries: browser permission prompt -> page JS; caller -> recorder API; audio callback. The upload/storage boundary is out of scope (#69 / PR #72).
- STRIDE: Spoofing n/a; Tampering via caller options (`bufferSize` normalized, `maxDurationMs` type/range validated); Repudiation - no local audit trail by design (audio is never persisted); Information disclosure - the main risk (monitoring, hidden capture, leakage of the take); DoS - memory/timer pressure; Elevation - only the browser-owned mic permission.

## Findings
| ID | Title | Severity | Status |
|----|-------|----------|--------|
| F-01 | `stop()` during a pending `start()` does not invalidate the start; capture begins after stop rejects | Low | Open |
| F-02 | `cancel()` defers mic release until `AudioContext.resume()` settles; a never-settling resume leaves the stream live | Low | Open |
| F-03 | Max-duration cap is sample-clock based only; no wall-clock backstop if the audio callback stalls | Low | Open |
| F-04 | Exceptions from auto-stop encoding, `onAutoStop` or level callback escape the audio callback | Low | Open |
| F-05 | Memory bound is caller-controlled and peak is ~2x PCM (doubling buffer) plus synchronous WAV encode | Low | Open |
| F-06 | `stopTracksOnStop: false` leaves the mic live after stop/cancel with no release helper | Info | By design |
| F-07 | `countIn` is uncapped and uncancellable (timer storm for huge `beats`; clicks after cancel) | Info | Open |
| F-08 | `context.close()` is fire-and-forget; rapid takes can exhaust the per-page AudioContext limit | Info | Open |
| F-09 | Error mapping is coarse (`AbortError` -> busy, `OverconstrainedError` -> not found) and drops the cause | Info | Open |
| F-10 | `stop()` returns the cached take after a previous stop/auto-stop | Info | Open |

## Finding Details
### F-01 - `stop()` during pending `start()` (Low, confidence high)
- CWE-404 (Improper Resource Shutdown or Release); CVSS n/a (local lifecycle defect, no adversarial vector).
- Location: `apps/web/src/services/recording.ts:318-323`, `356-360`, `374-380`.
- Description: only `cancel()` bumps `startGeneration`. If `stop()` is called while `start()` awaits `ctx.resume()`, it rejects ("No recording is in progress") and `start()` then completes, leaving `recording=true` and the mic live.
- Evidence: `stop()` checks `!recording` and throws (`recording.ts:356-360`); `start()` checks only `generation !== startGeneration` (`321-323`); `cancel()` alone increments the generation (`376`).
- Impact: unexpected continued local capture and a mic indicator that stays on after the user asked to stop; no data leaves the device.
- Reproduction: stub `AudioContext.resume()` with a pending promise, call `start(stream)`, then `stop()`, then resolve - `isRecording()` is true and `track.stop` is not called.
- Remediation: hold the pending stream in the recorder closure; make `stop()` invalidate the generation and stop those tracks (or document that `cancel()` is the only valid abort and reject `stop()` explicitly in the UI).
- References: MDN `MediaStreamTrack.stop`, Web Audio `resume()`.

### F-02 - Deferred mic release on cancel (Low, confidence high)
- CWE-404; CVSS n/a.
- Location: `apps/web/src/services/recording.ts:318-323`, `374-380`; test `recording.test.ts:410-429`.
- Description: the comment at `375` acknowledges cleanup "runs when resume() settles". If `resume()` never settles (autoplay-policy suspension), `cancel()` returns without stopping the tracks.
- Evidence: `cancel()` in the non-recording branch only clears `finalResult` (`377-379`); tracks are stopped later in `start()`'s catch (`346-350`). The test resolves the fake resume, so the non-settling case is untested.
- Impact: mic indicator stays on indefinitely after cancel; no samples are captured because the graph is not yet connected.
- Remediation: keep a reference to the pending `MediaStream` and call `track.stop()` synchronously in `cancel()`; add a resume timeout/abort.
- References: Web Audio API autoplay policy.

### F-03 - Sample-clock-only duration cap (Low, confidence medium)
- CWE-400 (Uncontrolled Resource Consumption); CVSS n/a.
- Location: `apps/web/src/services/recording.ts:283-303`.
- Description: `maxDurationMs` is enforced inside `handleProcess` from captured samples. If the processor stops firing (suspended context, OS sleep, starved callback), the cap never fires and the stream stays live.
- Evidence: the only cap check is `recording.ts:302`; `teardown()` is reached only via `stop()`, `cancel()` or `finalizeAuto()`.
- Impact: mic can stay open past the intended cap; no audio is captured while callbacks are stalled.
- Remediation: add a wall-clock `setTimeout(maxDurationMs)` backstop that calls the same finalize path, and listen for track `ended`/`mute`.

### F-04 - Uncaught callback exceptions (Low, confidence high)
- CWE-754 (Improper Check for Unusual or Exceptional Conditions); CVSS n/a.
- Location: `apps/web/src/services/recording.ts:270-281`, `296-302`.
- Description: `finalizeAuto()` lets `buildResult()`/`encodeWav()` errors and `onAutoStop` exceptions escape; a throwing `levelListener` also escapes. On the encode failure path `teardown()` still runs (finally), so the mic is released, but `finalResult`/notification are lost.
- Evidence: no try/catch around `options.onAutoStop?.(result)` (`280`) or `levelListener(...)` (`296`).
- Remediation: catch and route to an `onError` callback; always set `finalResult` or a failure state.

### F-05 - Memory bound characteristics (Low, confidence high)
- CWE-400; CVSS n/a.
- Location: `apps/web/src/services/recording.ts:195-200`, `245-254`, `256-268`.
- Description: `maxDurationMs` accepts any positive finite value; the growable buffer doubles capacity; `encodeWav` allocates a second full 16-bit copy synchronously on the main thread. Default 10 min at 48 kHz mono is ~115 MB Float32 (capacity up to ~2x) + ~58 MB WAV.
- Impact: potential tab OOM/jank on constrained devices; self-inflicted, not a confidentiality issue.
- Remediation: enforce an internal hard ceiling (independent of caller), preallocate from the cap, or encode incrementally; document the recommended UI cap.

### F-06 - `stopTracksOnStop: false` (Info)
- Location: `apps/web/src/services/recording.ts:201`, `232-237`.
- Intentional for consecutive takes, but there is no `release()` helper and the mic indicator stays on until the caller stops the tracks. Document the ownership contract in the #71 integration.

### F-07 - `countIn` (Info)
- Location: `apps/web/src/services/recording.ts:171-182`.
- One timer per beat, no cap and no cancellation. A huge `beats` value creates a timer storm; beats keep firing after the user cancels the count-in. Cap `beats` and return a cancellable handle.

### F-08 - Fire-and-forget context close (Info)
- Location: `apps/web/src/services/recording.ts:238-241`.
- Track release is synchronous (good), but context closure is not awaited; many rapid takes can hit the browser's AudioContext limit and make later starts fail. Reuse one context or await closure.

### F-09 - Coarse error mapping (Info)
- Location: `apps/web/src/services/recording.ts:102-114`.
- Messages are generic (good, no device ID/label/raw error leakage), but `AbortError` -> "busy" and `OverconstrainedError` -> "not found" are misleading and the original cause is discarded. Preserve `cause` and refine the mapping.

### F-10 - Cached result semantics (Info)
- Location: `apps/web/src/services/recording.ts:356-359`.
- After a stop/auto-stop, `stop()` returns the same take again. A caller can mistake it for a new capture; clear or explicitly consume the result.

## Controls Verified
- No module-level capture or side effects: `getUserMedia` exists only inside `requestMicrophone()` (`recording.ts:84-115`); the recorder consumes a caller-provided stream (`305`).
- No monitoring path: the processor is connected through a zero-gain node (`327-332`); asserted by `recording.test.ts:310-320`.
- Mic release on the normal and failure paths: `track.stop()` in `teardown()` (`232-237`) and on failed start (`346-350`); tests `279-280`, `373-384`, `397-408`, `431-442`.
- Audio stays in memory: no `fetch`/XHR/WebSocket/beacon, storage, object URL, `FormData`, `eval` or logging sink in `recording.ts` (searched); the take is returned only as a `Blob` to the caller.
- WAV encoder validates sample rate and channel shape, clamps samples and writes every output byte (no uninitialized memory in the blob) (`129-168`).
- Error messages do not leak device IDs, labels or raw browser errors (`104-113`).
- No new dependency, no HTML/injection surface; the diff is limited to the two files.

## Coverage Checklist
| Area | Result |
|------|--------|
| Permission handling / no capture without an explicit call | Reviewed - pass |
| Hidden capture / user gesture | Reviewed - no side effects; browser enforces the prompt |
| Monitoring / feedback loop | Reviewed + unit test - pass (gain 0) |
| Stream/context lifecycle (mic indicator) | Reviewed - F-01, F-02, F-03, F-08 |
| Error messages | Reviewed - pass; F-09 |
| Memory bounds / max duration | Reviewed - F-05; cap validated at head |
| Data handling (in-memory only, no leakage sinks) | Reviewed - pass |
| Dependencies / supply chain | Reviewed - no new dependency |
| Dynamic verification (real browser/mic indicator, permission prompts) | NOT PERFORMED - no pentest-verifier/subagent tooling in this environment; jsdom cannot validate browser mic behavior |

## Tools and Versions
git; gh 2.108.0; vitest 5.1.2 (recording suite: 31/31 passed); manual static review of the full diff. No dependency or secrets scan was needed (no dependency/config change). No subagent specialists were available.

## Remediation Plan
- Before #71 UI integration: F-01, F-02 (mic-release guarantees), F-03 (wall-clock backstop).
- Next: F-04, F-05, F-07, F-08, F-09, F-10.
- F-06: document the caller-owned stream contract.

## Gate Decision
**PASS** - no Critical/High findings. Low/Info findings are tracked as follow-ups; F-01/F-02 are recommended before the UI consumes the engine.
