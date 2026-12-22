# ADR 0001: Desktop and mobile application shells

- Status: Accepted
- Date: 2026-12-22
- Approved: 2026-12-22 by the project owner
- Decision owners: Tech Lead, Software Architect, Security Lead
- Related issue: #137

## Context

Stem VS Studio is a Vue 3 single-page application backed by a hosted Node API,
PostgreSQL, Redis/BullMQ, S3-compatible storage and a Python audio processor.
Audio processing must stay on the server. The clients need playback, mixing,
recording, uploads, signed-URL media, ZIP export/downloads, lyrics, chords and
save/share flows.

The same `apps/web` codebase must serve web, desktop and mobile. The existing
web experience must not change. Desktop targets are Windows and macOS; Linux is
evaluated but not assumed. Mobile targets are iOS and Android.

The application is audio-heavy: HTML media elements are routed through Web
Audio (`MediaElementAudioSourceNode`, `StereoPannerNode`, a SoundTouch
`AudioWorkletNode`), and recording uses `getUserMedia` plus a
`ScriptProcessorNode`. Webview differences therefore matter more than for a
typical CRUD app.

## Decision

### Mobile: Capacitor

Use **Capacitor 9.x** (`@capacitor/core` 9.2.0 at the time of writing) with the
existing Vue build. Keep the web app as the only UI codebase and add a thin
native shell.

- Native projects live in wrapper directories (`apps/mobile/ios`,
  `apps/mobile/android`) that consume the built `apps/web` assets.
- Use Capacitor plugins only behind one platform module
  (`apps/web/src/platform`): secure storage, filesystem/share, app lifecycle,
  deep links and microphone permissions.
- The refresh token is stored in iOS Keychain / Android Keystore-backed secure
  storage, never `localStorage`.
- Capacitor 9 requires Node 24+, Xcode 27+, Android Studio 2026.1.4+, iOS 16+
  and Android API 26+. The repository's Node 22 CI will need a separate Node 24
  job for the mobile wrappers.

Alternatives rejected: React Native/Expo, Flutter and fully native apps would
rewrite the shared Vue UI. Tauri 2 mobile is technically possible but has a
smaller plugin ecosystem and less mature tooling for our iOS/Android needs.

### Desktop: Tauri 2, with Electron as the audio fallback

Use **Tauri 2.x** (`@tauri-apps/cli` 2.13.1 at the time of writing) for Windows
and macOS, bundling the built web assets locally and calling the hosted API.

- Windows uses WebView2 (Chromium-based), macOS uses WKWebView.
- The Rust core exposes only the minimum capabilities: save dialog, file
  write/share, and opening external links. No shell or arbitrary filesystem
  access.
- The webview loads bundled local assets, never arbitrary remote pages.
  Navigation and new-window creation are restricted, and a strict CSP is set.
- **Linux is experimental in Phase 2.** Tauri uses WebKitGTK there; its audio
  and graphics behavior varies by distribution and driver. It must pass the
  same audio spike as Windows/macOS before being called supported.

Electron 45.x is the documented fallback if the Phase 2 audio spike shows that
WKWebView or WebView2 cannot support the required Web Audio graph reliably.
Electron bundles Chromium, so audio behavior is the most predictable, at the
cost of a much larger installer and a larger security surface.

## Alternatives considered

| Option | Pros | Cons | Decision |
|---|---|---|---|
| Capacitor + Tauri | Small installers, secure-by-default Rust core, native dialogs, one Vue UI | System webviews differ; Linux WebKitGTK risk; Rust toolchain | **Recommended** |
| Capacitor + Electron | One Chromium engine on desktop, official Linux support, predictable Web Audio | ~100 MB+ installer, Node in the main process, larger attack surface, 8-week upgrade cadence | Fallback |
| PWA only | No native wrappers | No OS secure storage, weak file-save/share, iOS install/audio limits | Rejected |
| React Native / Flutter / native | Best native feel | Duplicate UI and business logic | Rejected |

## Consequences and risks

- Three desktop/mobile webview families must be tested: Chromium (WebView2,
  Android WebView), WebKit (WKWebView on macOS/iOS) and WebKitGTK (Linux).
- iOS does not let pages set `HTMLMediaElement.volume`; track volume, master
  volume and pan must move into the Web Audio graph with gain nodes. This is a
  Phase 1/3 requirement, not a shell choice.
- Cross-origin refresh cookies are unreliable in app webviews. App clients need
  a separately designed refresh-token delivery and OS secure storage.
- Full WAV stems are large (PCM16 44.1 kHz stereo is about 10.6 MB per minute
  per stem). Mobile memory needs a real-device spike and, if it fails, a
  compressed playback format while exports remain WAV 48 kHz/24-bit.
- Linux support is not promised by this ADR.
- Store publishing, signing and production deployment remain out of scope.

## Revisit triggers

- Phase 2 audio spike fails on macOS WKWebView or Windows WebView2: switch to
  Electron before building the full desktop app.
- Capacitor 9's Node 24/Xcode 27 requirements conflict with the project's
  toolchain: pin Capacitor 8 (maintenance) explicitly instead of mixing major
  versions.
- Secure storage plugin is unmaintained or lacks a commercial-friendly
  license: implement a small native Keychain/Keystore bridge behind the
  platform module.

## References

- Capacitor 9 support policy: https://capacitorjs.com/docs/main/reference/support-policy
- Capacitor environment setup: https://capacitorjs.com/docs/getting-started/environment-setup
- Tauri webview versions: https://v2.tauri.app/reference/webview-versions/
- Tauri Linux graphics issues: https://v2.tauri.app/develop/debug/linux-graphics/
- Electron security checklist: https://www.electronjs.org/docs/latest/tutorial/security/
- Electron releases: https://releases.electronjs.org/
