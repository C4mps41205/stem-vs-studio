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

The authenticated library reads `GET /api/projects` and uses the API's per-user ownership checks. Search and status filters operate on the returned project list; the list response does not include track counts, so the project workspace reads `GET /api/projects/:projectId` for available stems. No sample projects are inserted into the UI.

## Upload and separation

The separation screen accepts one WAV, MP3, FLAC, M4A, AAC, or OGG file up to 100 MB. It requests a signed source upload, sends the file directly to storage, waits for `POST /api/uploads/:fileId/complete`, then creates the project and starts `POST /api/projects/:projectId/separation-jobs`. Job status is read from `GET /api/jobs/:jobId`; the UI does not simulate percentage progress or successful completion.

Upload, project creation, queue errors, and status polling can be retried from the last confirmed step. A failed separation can be resubmitted without uploading the source again. The API and storage services must be reachable from the browser, and the storage CORS origin must include the configured web app origin.

## Build

From this directory, run:

```bash
npm run build
```
