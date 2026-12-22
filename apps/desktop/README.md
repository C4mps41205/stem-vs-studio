# Stem VS Studio Desktop

Tauri 2 shell for the shared `apps/web` Vue application.

## Prerequisites

- Node 22+ for the repository tooling.
- Rust stable (`rustup`) with the platform target.
- Windows: WebView2 Runtime and the MSVC build tools (Desktop development with C++).
- macOS: Xcode command-line tools.
- Linux (experimental): WebKitGTK 4.1 development packages and the Tauri prerequisites.

## Development

```powershell
cd apps/desktop
npm install
npm run dev
```

`beforeDevCommand` starts the web Vite server, and `devUrl` points Tauri at
`http://localhost:5173`.

## Production build

```powershell
cd apps/web
npm install
npm run build
cd ../desktop
npm run build
```

The desktop shell bundles `apps/web/dist`; it does not load remote application
code. The webview still talks to the hosted API and signed storage URLs, which
must be allowed by the CSP and CORS configuration.

## Native surface

- Save dialog and streamed file write for stem/export downloads.
- Opener for HTTP(S) external links only.
- Keyring commands and a platform adapter for the refresh token (Windows
  Credential Manager, macOS Keychain). **Auth wiring is a separate task**; the
  adapter is scaffolded but not yet consumed by the session flow.

There is no shell execution, Node.js integration or remote privileged content.
Filesystem writes are limited to user-selected paths under the configured
download/document/desktop scopes.

## Verification status

- Frontend adapter tests: see `apps/web/src/platform/desktop.test.ts`.
- Rust compile and real desktop run: **not yet verified in this environment**
  because the Rust/MSVC toolchain is not installed. Do not claim a desktop build
  until `npm run build` and the Windows/macOS acceptance matrix pass.
- Linux is experimental until the WebKitGTK audio/graphics spike passes.
