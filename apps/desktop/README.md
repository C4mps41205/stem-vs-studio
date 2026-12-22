# Stem VS Studio Desktop (Windows)

Electron shell for the shared `apps/web` Vue application.

## Prerequisites

- Node 22+ and npm.
- Windows 10/11.
- No Rust or MSVC toolchain is required for the Electron shell.

## Development

```powershell
# terminal 1: web UI with HMR
cd apps/web
npm run dev

# terminal 2: desktop shell pointed at Vite
cd apps/desktop
npm install
$env:SVS_DEV_URL = "http://localhost:5173"
npm run dev
```

Without `SVS_DEV_URL`, the shell loads the built assets from `apps/web/dist`.

## Production build

```powershell
cd apps/desktop
npm install
npm run build
```

This builds `apps/web`, packages the Electron app and creates the Windows NSIS
installer under `apps/desktop/release/`.

## Security model

- The renderer loads only bundled local content in production.
- `contextIsolation`, sandboxing and `webSecurity` are enabled; Node integration
  is disabled.
- The preload exposes only token storage, save dialogs/streamed writes and
  HTTP(S) external links.
- IPC handlers validate URLs and use user-selected save paths.
- A strict CSP is injected for packaged `app://bundle` content. Allowed API and
  storage origins come from `SVS_CONNECT_ORIGINS` (comma-separated); the default
  is the local development origins. Deployments must set it to their HTTPS API
  and storage origins.
- API and storage CORS must allow the desktop origin `app://bundle`.
- Refresh tokens are encrypted with Electron `safeStorage` (Windows DPAPI) in
  the app user-data directory.
- Navigation and new windows are restricted; external HTTP(S) links go to the
  system browser.

## Maintenance

Electron ships a new major every 8 weeks and supports the latest three stable
majors. Upgrade at least every second major, and immediately for security
advisories. Rebuild and re-run the Windows acceptance checklist after each
upgrade.

## Verification status

- Windows NSIS installer build: **verified in this environment** with
  `electron-builder 26.18.0` and Electron `45.8.2`.
- Renderer adapter tests: `apps/web/src/platform/electron.test.ts`.
- Main-process utility tests: `npm test` in this directory.
- End-to-end interactive acceptance (login persistence, upload, separate, play,
  record, export) still requires running the installed app on Windows.
