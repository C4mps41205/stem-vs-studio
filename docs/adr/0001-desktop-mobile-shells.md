# ADR 0001: Desktop and mobile application shells

- Status: Accepted
- Date: 2026-12-22
- Approved: 2026-12-22 by the project owner
- Scope amended: 2026-12-22 to Windows desktop and Android mobile only
- Decision owners: Tech Lead, Software Architect, Security Lead
- Related issue: #137

## Context

Stem VS Studio is a Vue 3 single-page application backed by a hosted Node API,
PostgreSQL, Redis/BullMQ, S3-compatible storage and a Python audio processor.
Audio processing must stay on the server. The clients need playback, mixing,
recording, uploads, signed-URL media, ZIP export/downloads, lyrics, chords and
save/share flows.

The same `apps/web` codebase must serve web, desktop and mobile. The existing
web experience must not change. The owner has limited access to non-Windows
development environments, so the initial native targets are:

- Desktop: **Windows**.
- Mobile: **Android**.

Other targets are out of scope until requested.

The application is audio-heavy: HTML media elements are routed through Web
Audio (`MediaElementAudioSourceNode`, `StereoPannerNode`, a SoundTouch
`AudioWorkletNode`), and recording uses `getUserMedia` plus a
`ScriptProcessorNode`. Webview differences matter more than for a typical CRUD
app.

## Decision

### Mobile: Capacitor for Android

Use **Capacitor 9.x** (`@capacitor/core` 9.2.0 at the time of writing) with the
existing Vue build. Keep the web app as the only UI codebase and add a thin
Android shell.

- The Android project lives in `apps/mobile/android` and consumes the built
  `apps/web` assets.
- Use Capacitor plugins only behind one platform module
  (`apps/web/src/platform`): secure storage, filesystem/share, app lifecycle,
  deep links and microphone permissions.
- The refresh token is stored in Android Keystore-backed secure storage, never
  `localStorage`.
- Capacitor 9 requires Node 24+, Android Studio 2026.1.4+, and Android API 26+.
  The repository's Node 22 CI will need a separate Node 24 job for the mobile
  wrapper.

Alternatives rejected: React Native/Expo, Flutter and a fully native Android app
would rewrite the shared Vue UI. Tauri mobile has a smaller Android plugin
ecosystem for our needs.

### Desktop: Tauri 2 for Windows

Use **Tauri 2.x** (`@tauri-apps/cli` 2.13.1 at the time of writing) for Windows,
bundling the built web assets locally and calling the hosted API.

- Windows uses WebView2 (Chromium-based).
- The Rust core exposes only the minimum capabilities: save dialog, file write
  to user-selected paths, and opening HTTP(S) links. No shell or arbitrary
  filesystem access.
- The webview loads bundled local assets, never arbitrary remote pages.
  Navigation and new-window creation are restricted, and a strict CSP is set.

Electron 45.x is the documented fallback if the Phase 2 audio spike shows that
WebView2 cannot support the required Web Audio graph reliably. Electron bundles
Chromium, so audio behavior is predictable, at the cost of a larger installer
and a larger security surface.

## Alternatives considered

| Option | Pros | Cons | Decision |
|---|---|---|---|
| Capacitor + Tauri | Small installers, secure-by-default Rust core, native dialogs, one Vue UI | Rust toolchain; WebView2 version differences | **Recommended** |
| Capacitor + Electron | One Chromium engine on desktop, predictable Web Audio | ~100 MB+ installer, Node in the main process, larger attack surface, 8-week upgrade cadence | Fallback |
| PWA only | No native wrappers | No OS secure storage, weak file-save/share, limited recording permissions | Rejected |
| React Native / Flutter / native | Best native feel | Duplicate UI and business logic | Rejected |

## Consequences and risks

- Both initial native targets use Chromium-based webviews: WebView2 on Windows
  and Android WebView on Android. Audio behavior still needs real-device tests
  but the engine family is consistent.
- `HTMLMediaElement.volume` behavior differs by platform; track/master volume
  and pan must move into the Web Audio graph with gain nodes. This is a Phase
  1/3 requirement, not a shell choice.
- Cross-origin refresh cookies are unreliable in app webviews. App clients use
  the device-authorization flow and OS secure storage.
- Full WAV stems are large (PCM16 44.1 kHz stereo is about 10.6 MB per minute
  per stem). Mobile memory needs a real-device spike and, if it fails, a
  compressed playback format while exports remain WAV 48 kHz/24-bit.
- Android Studio and the Android SDK are required for mobile builds; Windows
  MSVC build tools and Rust are required for desktop builds.
- Store publishing, signing and production deployment remain out of scope.

## Revisit triggers

- Phase 2 audio spike fails on Windows WebView2: switch to Electron before
  building the full desktop app.
- Capacitor 9's Node 24 requirement conflicts with the project's toolchain: pin
  Capacitor 8 (maintenance) explicitly instead of mixing major versions.
- Secure storage plugin is unmaintained or lacks a commercial-friendly
  license: implement a small native Keystore bridge behind the platform module.
- The owner requests another platform: start a new ADR amendment and spike.

## References

- Capacitor 9 support policy: https://capacitorjs.com/docs/main/reference/support-policy
- Capacitor environment setup: https://capacitorjs.com/docs/getting-started/environment-setup
- Capacitor Android documentation: https://capacitorjs.com/docs/android
- Tauri webview versions: https://v2.tauri.app/reference/webview-versions/
- Electron security checklist: https://www.electronjs.org/docs/latest/tutorial/security/
- Electron releases: https://releases.electronjs.org/
