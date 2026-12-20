# API (`apps/api`)

Node.js + TypeScript API for Stem VS Studio, built with Express 4 and validated with zod.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the API in watch mode (`tsx`). |
| `npm run build` | Compile to `dist/`. |
| `npm start` | Run the compiled API. |
| `npm run typecheck` | Type-check without emitting. |
| `npm test` | Run the Vitest suite. |
| `npm run migrate` | Apply pending SQL migrations. |

## System logs

The API writes structured JSON logs with pino. Log records are also mirrored
into a bounded in-memory ring buffer (500 entries, oldest dropped first) that
backs the system logs viewer. Entries are capped in size and context is
sanitized before being stored.

### `GET /api/system/logs`

Requires authentication (`Authorization: Bearer <access-token>`).

Query parameters (all optional):

| Parameter | Values | Default | Description |
| --- | --- | --- | --- |
| `level` | `debug` \| `info` \| `warn` \| `error` | - | Minimum level to include. |
| `source` | `api` \| `web` | - | Entry origin. |
| `limit` | integer `1..500` | `100` | Maximum entries returned. |
| `since` | ISO 8601 datetime | - | Only entries at or after this time. |

Response `200`:

```json
{
  "entries": [
    {
      "id": "5c9f2c1e-8a6d-4f6f-9f1a-1a2b3c4d5e6f",
      "timestamp": "2026-01-01T12:00:00.000Z",
      "level": "info",
      "source": "api",
      "message": "request completed",
      "context": { "req": { "method": "GET", "url": "/health" } }
    }
  ]
}
```

Entries are returned newest first. Both logs routes are hidden behind two
gates:

- When the viewer is disabled they respond `404 { "error": "not_found" }`
  without revealing the feature.
- When `LOGS_VIEWER_ALLOWED_EMAILS` is set, authenticated users whose email is
  not listed get `403 { "error": "forbidden" }`.

The viewer is opt-in (`LOGS_VIEWER_ENABLED=true`). Production must keep it
disabled unless the deployment intentionally exposes it, and should set the
email allowlist. The API assumes a trusted deployment: any authenticated user
that passes these gates can read the logs.

### `POST /api/system/logs/client`

Requires authentication and is rate-limited. Used by the web app to forward
browser logs; the server assigns the id and forces `source` to `"web"`.

Request body:

```json
{
  "entries": [
    {
      "level": "warn",
      "message": "render failed",
      "timestamp": "2026-01-01T12:00:00.000Z",
      "context": { "component": "Timeline" }
    }
  ]
}
```

- `entries`: at most 20 items per request.
- `message`: 1 to 2000 characters.
- `timestamp`: optional ISO 8601 datetime. Server time is used when it is
  missing or more than 5 minutes away from the server clock; otherwise the
  value is normalized to ISO 8601.
- `context`: optional object; secret-looking keys (`password`, `token`,
  `authorization`, `cookie`, `secret`, `apiKey`, `refreshToken`, ...) are
  dropped, depth is capped at 5 and the serialized size at 8 KB.

Response `201 { "accepted": 1 }`. The route is rate-limited (30 requests per
minute per authenticated user) and follows the same 404/403 gates as the GET
route.

## Logging environment variables

| Variable | Values | Default | Description |
| --- | --- | --- | --- |
| `LOG_LEVEL` | `fatal` \| `error` \| `warn` \| `info` \| `debug` \| `trace` \| `silent` | `info` | Minimum level emitted by pino. |
| `LOGS_VIEWER_ENABLED` | `true` \| `false` | `false` | Opt-in switch for both system logs routes. `.env.example` enables it for local dev; keep it `false` in production unless intentionally exposed. |
| `LOGS_VIEWER_ALLOWED_EMAILS` | comma-separated emails | unset (any authenticated user) | Restricts both system logs routes to the listed users (`403` otherwise). Production should set it. |

Sensitive data is redacted from logs: `authorization`, `cookie`, `referer`
and API-key headers, `set-cookie`, request bodies, passwords, tokens and
secrets. Request URLs are logged without their query string, and error objects
are reduced to `{ type, message, stack, status/statusCode, code }` so
credentials carried in extra error properties are never logged.

## Recorded tracks

User-recorded overdubs are stored as `file_objects` with purpose
`recorded_track` and linked to `tracks` rows of type `recorded`
(`start_offset_ms` = playhead position when the capture started). All routes
require authentication and project ownership; uploads are rate limited per
user.

| Route | Description |
| --- | --- |
| `POST /api/projects/:projectId/recorded-tracks/uploads` | Creates a pending recording object and returns a presigned `PUT` URL (`contentType`: `audio/wav` \| `audio/webm`, `sizeBytes`). The declared size is signed into the URL. |
| `POST /api/projects/:projectId/recorded-tracks/:fileId/complete` | Verifies the uploaded object size, marks it uploaded and creates the track (idempotent; optional `checksumSha256`, `name`, `startOffsetMs`). |
| `PATCH /api/tracks/:trackId` | Updates a recorded track (`name`, `startOffsetMs`, `volumeDb`, `pan`, `isMuted`, `isSolo`). |
| `DELETE /api/tracks/:trackId` | Deletes a recorded track and soft deletes its audio and waveform objects. |
| `POST /api/files/:fileId/waveform` | Stores client-computed waveform peaks (`ffmpeg-mono-peak-v1` format, max 32 KiB) beside the recording; `GET /api/files/:fileId/waveform` then serves them. |

Limits: `MAX_RECORDING_BYTES` (default 100 MB) per recording and at most 20
recorded tracks per project (enforced again at completion).

## Environment

Copy `.env.example` to `.env` and fill in the required values (`DATABASE_URL`,
`REDIS_URL`, JWT/TOTP secrets, S3 and SMTP settings).
