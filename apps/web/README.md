# Web Design Foundation

The web app uses Tailwind CSS 4 through the Vite plugin. Keep shared visual values in `src/style.css` and reuse them as Tailwind utilities instead of adding one-off colors or duplicate CSS declarations.

## Semantic theme tokens

| Token | Use |
| --- | --- |
| `canvas` | Main page and input background |
| `panel`, `panel-raised` | Layered surfaces and selected navigation |
| `line` | Borders and dividers |
| `primary`, `muted` | Main and supporting text |
| `accent`, `accent-strong` | Restrained teal actions and focus |
| `font-sans` | Shared interface typeface stack |

Use the corresponding utilities such as `bg-canvas`, `bg-panel`, `border-line`, `text-primary`, `text-muted`, and `text-accent`. Use Tailwind's standard spacing scale (`p-*`, `px-*`, `gap-*`, and related utilities) rather than introducing arbitrary spacing values.

## Shared primitives

- `BaseButton.vue` provides primary, secondary, and ghost variants with a consistent focus and disabled treatment.
- `BaseInput.vue` requires a visible label and supports standard input types, descriptions, and `v-model`.
- `BaseCard.vue` supplies the shared bordered surface.
- `StatusBadge.vue` presents the supported processing states with consistent semantic colors.

Keep controls keyboard-operable, retain visible focus indicators, and check layouts at narrow viewport widths when adding screens.

## Authentication and sessions

The web router protects project routes and restores sessions through the API refresh endpoint. The access token stays in application memory; the refresh token is sent only in the API's existing HttpOnly cookie. Do not persist tokens in `localStorage` or expose them in URLs.

Auth requests use `VITE_API_BASE_URL` and include credentials so the browser can send the refresh cookie. Set the API's `WEB_ORIGIN` to the web app origin for local development.

The current auth API has no resend-verification endpoint. An expired or missing verification link must be handled through the project maintainer until that API capability is added.

## Project library

The authenticated library reads `GET /api/projects` and uses the API's per-user ownership checks. Search and status filters operate on the returned project list. The workspace reads `GET /api/projects/:projectId` for project and source-file details, then uses `GET /api/projects/:projectId/jobs` to select the latest active or successful separation and its API-provided stem file IDs. It does not infer stems from stale project tracks or create placeholder audio URLs.

## Upload and separation

The separation screen accepts one WAV, MP3, FLAC, M4A, AAC, or OGG file up to 100 MB. It requests a signed source upload, sends the file directly to storage, waits for `POST /api/uploads/:fileId/complete`, then creates the project and starts `POST /api/projects/:projectId/separation-jobs`. Job status is read from `GET /api/jobs/:jobId`; the UI does not simulate percentage progress or successful completion.

Upload, project creation, queue errors, and status polling can be retried from the last confirmed step. A failed separation can be resubmitted without uploading the source again. The API and storage services must be reachable from the browser, and the storage CORS origin must include the configured web app origin.

## Audio playback workspace

The project workspace uses the authenticated `GET /api/files/:fileId/url` endpoint for short-lived playback URLs and `GET /api/files/:fileId/waveform` for bounded waveform peaks. Missing waveform data is non-fatal: the track remains playable and shows a waveform-unavailable state. Source and generated stems are loaded as aligned audio elements with shared play/pause and seeking, plus per-track mute, solo, and volume controls.

Each stem download requests a fresh signed URL and transfers that file only after the user activates its download action. Storage requests omit API credentials; the storage bucket must allow browser `GET` requests from the configured web origin. Loading, processing, missing-media, waveform, and playback failures remain visible in the workspace.

### Recording takes
The workspace can record a new track over the playing stems with the microphone (`src/services/recording.ts`): the user picks an input device, the session counts in one bar, starts the stems, captures mono 16-bit PCM WAV and saves it through the recorded-tracks API (`src/services/recorded-tracks.ts`). The take is padded with silence up to the playhead offset before upload, so the stored audio is already aligned with the project timeline and `start_offset_ms` is stored as 0 for these takes - consumers must not offset them again. Recorded rows reuse the stem controls (mute, solo, volume, pan) and support inline rename and delete. The state machine (`src/services/recording-session.ts`) is plain TypeScript and unit tested; `startOffsetMs` is sampled after capture begins from the element clock, compensated for pitch-shift latency.

## System logs

The authenticated `/logs` page reads `GET /api/system/logs` and shows front-end (`web`) and API (`api`) entries with source and minimum-level filters, text search over the loaded messages, expandable JSON context, and manual or automatic refresh. Auto-refresh polls every few seconds and pauses while the browser tab is hidden. The API answers 404 when the logs viewer is disabled in the environment; the page explains that state instead of showing a generic error.

`src/services/logger.ts` keeps a bounded in-memory buffer, captures `window.onerror`, unhandled promise rejections, and Vue render errors, and ships entries in batches of at most 20 to `POST /api/system/logs/client` every few seconds and on errors. Shipping only happens for signed-in users and fails silently. Failed API requests are recorded with method, path, and status only - never request bodies, headers, or tokens. Messages are capped at 2,000 characters and contexts at 8 KB before buffering, mirroring the API limits so one oversized entry cannot reject a batch. The logger uses `loglevel` for leveled browser logging (the logging library requested for the project), and pending entries are dropped when the signed-in user changes.

## Build

From this directory, run:

```bash
npm run build
```

## Versioning

The version shown in the shell footer comes from the GitHub releases: set
`VITE_APP_VERSION` to the release tag (for example `1.4.2`) when building a
release. Local builds without it show `dev`.

