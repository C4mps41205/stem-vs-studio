# Desktop and mobile platform plan (Phase 0)

- Issue: #137
- ADR: [0001-desktop-mobile-shells](adr/0001-desktop-mobile-shells.md)
- Status: discovery complete, technology approval pending

## Verified static-analysis findings

All nine findings were checked against the current code. None was wrong; the
nuances below change the implementation plan.

| # | Finding | Verdict | Evidence and implication |
|---|---|---|---|
| 1 | Refresh token is a `SameSite=Lax` HttpOnly cookie and is stripped from login/refresh bodies | Confirmed | `apps/api/src/modules/auth/auth.routes.ts:40-55` accepts body or cookie; `:46-54` sets `SameSite=Lax`, path `/api/auth`; `:91-119` removes `refreshToken` from responses. App origins (`capacitor://localhost`, `tauri://localhost`) are cross-site to the API, so the cookie cannot be the app's only refresh mechanism. |
| 2 | CORS allows only `WEB_ORIGIN`, which is also used by storage and e-mail links | Confirmed | `apps/api/src/app.ts:30-35`; `docker-compose.yml:39` (MinIO CORS); `apps/api/src/lib/mailer.ts:57,67`. Add a separate `APP_ORIGINS` allowlist for API/storage CORS; keep `WEB_ORIGIN` for browser links. |
| 3 | API base URL falls back to `http://localhost:3000` | Confirmed | `apps/web/src/services/api.ts:1`. Release builds must fail when `VITE_API_BASE_URL` is missing or not HTTPS. |
| 4 | iOS ignores `element.volume` | Confirmed | `apps/web/src/services/audio-playback.ts:49` sets `element.volume`. Pan uses a Web Audio panner and pitch shift uses an AudioWorklet. Track/master gain must move into the same Web Audio graph. Signed-URL CORS is only configured for `WEB_ORIGIN` today. |
| 5 | Whole tracks are downloaded as blobs | Confirmed | `apps/web/src/composables/useWorkspaceMedia.ts:14-30`. Processor stems are PCM16 WAV at 44.1 kHz stereo (`workers/audio-processor/src/audio.py`), about 10.6 MB per minute per stem. A 5-minute, 5-stem song is roughly 265 MB before the source. Exports stay WAV 48 kHz/24-bit. |
| 6 | Downloads rely on `link.download` and `window.location.href` | Confirmed | `apps/web/src/services/audio-media.ts:128-135`; `apps/web/src/views/ProjectWorkspaceView.vue:236`. Both need platform-specific save/share adapters. |
| 7 | Recording needs platform permissions and latency checks | Confirmed | `apps/web/src/services/recording.ts:80-110` uses `getUserMedia` with raw-input constraints. Permissions and round-trip latency must be measured on real devices. |
| 8 | No account deletion | Confirmed | No delete-account route or service exists. This is required for Apple review when account creation exists, and must also satisfy Google Play policy. |
| 9 | Workspace is not touch-first | Confirmed | Fixed 15 rem track header (`AudioTrackRow.vue:102`), 54 rem minimum timeline (`WorkspaceTimelinePanel.vue:189`) and a 320 px minimum lyrics panel. It is not usable at 360 px without a dedicated layout. |

## Proposed task breakdown

Owners are the protocol roles. Only Phase 0 tasks are executed now; later tasks
wait for approval.

| ID | Task | Owner | Depends on | Main risks | Acceptance criteria |
|---|---|---|---|---|---|
| P0-1 | Verify findings and write this plan | Tech Lead | - | Missing a platform-specific constraint | Every finding has code evidence or is marked wrong |
| P0-2 | ADR for Capacitor / Tauri / Electron | Software Architect | P0-1 | Webview audio differences | Recommendation, alternatives and risks documented |
| P1-1 | Refresh-token delivery for app clients | Software Architect + Security Lead | User approval | Token leakage, replay, insecure storage | Web keeps cookie-only flow; app flow is body-delivered over TLS, stored in OS secure storage, device/session revocable, failure paths tested |
| P1-2 | App origin allowlist | Backend Developer | P1-1 | Over-broad CORS | `APP_ORIGINS` is separate from `WEB_ORIGIN`; storage CORS uses both; e-mail links still use `WEB_ORIGIN`; tests cover allowed/denied origins |
| P1-3 | Platform abstraction module | Frontend Developer | P1-1 | Platform checks leaking into components | `apps/web/src/platform` exposes token storage, file save/share and external links; web adapter preserves current behavior; components import only the module |
| P1-4 | Account deletion proposal and migration | Database Engineer + Backend Developer + Security Lead | User approval of behavior | Irreversible data loss | Proposal lists every table and S3 object, retention, confirmation, auth invalidation, tests and migration before any destructive change |
| P2-1 | Desktop shell scaffold | DevOps + Frontend | P0-2 approval | Webview divergence | Bundled assets, no remote privileged content, minimal capabilities |
| P2-2 | Desktop permissions, CSP and save dialogs | Frontend + Security Lead | P2-1 | XSS escalation, path traversal | CSP enforced, navigation/new windows restricted, save dialog confined to user-chosen paths |
| P2-3 | Windows/macOS acceptance | QA Engineer | P2-2 | Audio/device differences | Login persists after restart, upload, separate, play, record, export on both OSes; Linux reported separately |
| P3-1 | Mobile audio spike | Frontend + QA | P0-2 approval, devices | iOS volume, memory, interruptions | Minimal iOS/Android build; 5-minute, 5-stem test; measured volume/mute/solo/pan/pitch/seek/sync/memory/interruptions |
| P3-2 | Real-device test script | QA Engineer | P3-1 | No devices or macOS available | Step-by-step script with expected observations and go/no-go template |
| P4-1 | Touch-first workspace layout | Frontend Developer | P3 go | Information density at 360 px | Usable at 360 px: mixer, timeline, lyrics and chord inspector remain reachable |
| P4-2 | Mobile platform features | Frontend + DevOps | P4-1 | Permissions, deep links | Secure storage, file picker/share sheet, microphone permission, safe areas, Android back, verification/reset links |
| P5-1 | Release readiness | DevOps + Documentation | P2/P4 | Signing and store policy | CI builds per platform, versioning, setup/signing/store checklists, privacy declarations and account-deletion documentation. No keys committed |

## Phase 1 scope proposal (next, after approval)

1. Design the app refresh-token contract with the Security Lead. The web
   continues to receive only the HttpOnly cookie; app clients receive a refresh
   token in a response body only when the request is identified as an app client
   by a server-controlled mechanism, not a client-chosen header alone.
2. Add `APP_ORIGINS` for API and storage CORS without changing e-mail links.
3. Introduce the `apps/web/src/platform` adapter module.
4. Propose account deletion covering database rows and S3 objects before any
   destructive migration.

## Decisions requested

1. Approve **Capacitor 9** for mobile.
2. Approve **Tauri 2** for desktop (recommended), or choose **Electron 45**.
3. Accept the Node 24 / Xcode 27 / Android Studio 2026.1.4 toolchain requirement
   for Capacitor 9, or explicitly choose Capacitor 8 maintenance.
4. Confirm Linux is experimental/unsupported for the first desktop release.
5. Confirm account deletion semantics: hard delete with immediate sign-out, or
   a retention window (for example 30 days) before physical deletion.

## Risks requiring real-device evidence

- iOS `HTMLMediaElement.volume` and audio-session interruptions.
- Memory with full WAV stems on mobile.
- Cross-origin refresh-token handling in Capacitor and Tauri webviews.
- Web Audio/AudioWorklet availability and latency in WKWebView, WebView2 and
  WebKitGTK.
- Microphone permission prompts and latency.
- Signed storage URL CORS for app origins.
