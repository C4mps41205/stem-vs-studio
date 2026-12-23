# Stem VS Studio

SaaS for audio stem separation and Virtual Sound (VS) creation, inspired by Moises Studio.

## Status

- Phase: Auth, project upload, separation jobs, playback workspace, lyrics persistence, recorded tracks, timeline editor, per-track chord analysis, click synthesis, and export ZIP implemented; M1 (Virtual Sound core) complete.
- Tracking: GitHub Issues (see repo issues).

## Product Goal (MVP)

- Upload audio (max 100 MB).
- Separate stems with Spleeter (`2stems`, `4stems`, `5stems`), Demucs (`htdemucs`, `htdemucs_ft`, `htdemucs_6s`, `hdemucs_mmi`, `mdx`, `mdx_extra`, `mdx_q`, `mdx_extra_q`), or Audio Separator (`as_mdxnet_voc_ft`, `as_mdxnet_inst_hq_3`, `as_kim_vocal_1`, `as_vr_vocal_4`).
- Detect tempo/grid and support manual fixed-BPM workflow.
- Detect chords per track with a trained ONNX model and show the sequence during playback.
- Detect lyrics from the project audio with vocal isolation and local Whisper ASR, then show synchronized lyrics with chords and guitar/piano diagrams.
- Build a simple VS timeline (click + guide cues) with drag/snap editing.
- Export ZIP (stems + click + guide, WAV 48 kHz / 24-bit).

## Confirmed Technical Decisions

- Frontend: Vue 3 + TypeScript.
- Desktop: Electron 45 (`apps/desktop`) for Windows. Mobile: Capacitor 9 for Android (planned). See `docs/adr/0001-desktop-mobile-shells.md`.
- Backend: Node.js (TypeScript).
- Database: PostgreSQL.
- Queue: Redis + BullMQ.
- Audio worker: Node.js/TypeScript + BullMQ; Python 3.10 processor in Docker (Spleeter, experimental Demucs, experimental Audio Separator/UVR, lv-chordia ONNX chord recognition, faster-whisper lyric transcription, TensorFlow, PyTorch, and FFmpeg).
- Storage: S3-compatible (MinIO local / S3 prod) with signed URLs.
- Auth: multi-user (email/password, email verification, strong password, password reset, optional TOTP 2FA + recovery codes).
- Limits (MVP): 100 MB upload, 1 active job per user (extra jobs queued).
- Language policy: **everything in the project/code/docs is in English**.

## Architecture (high level)

- `apps/web` (Vue/TS): library + editor UI (mixer, timeline, inspector).
- `apps/api` (Node/TS): auth, projects, timeline, jobs, exports, signed URLs.
- `workers/audio-worker` (Node/TypeScript): BullMQ queue consumer and PostgreSQL state transitions.
- `workers/audio-processor` (Python): Spleeter/Demucs/Audio Separator processing, lv-chordia chord recognition, and S3-compatible file transfer over a private HTTP API.
- `PostgreSQL`: source of truth. `Redis/BullMQ`: job orchestration. `S3`: artifacts.

## Repository Layout

- `apps/web` - Vue 3 + TypeScript web app (Vite)
- `apps/desktop` - Electron desktop shell for Windows
- `apps/mobile` - Capacitor Android shell
- `apps/api` - Node.js + TypeScript API (Express)
- `workers/audio-worker` - Node.js/TypeScript BullMQ worker
- `workers/audio-processor` - Python Spleeter, Demucs, and Audio Separator HTTP processor
- `docs/` - product/engineering docs
- `.ai-team/` - AI team protocol, context, and agent roles

## Getting Started (local)

### Prerequisites

- Node.js >= 20 (CI uses Node 22; test tooling may require 22), npm
- Docker + Docker Compose

### 0) Development tooling (lint/format)

One ESLint + Prettier standard shared by web, API and worker:

```bash
npm install        # root tooling only
npm run lint       # ESLint over apps/ and workers/
npm run format     # Prettier write
npm run format:check
```

Demucs is an experimental alternative and does not replace Spleeter. Its four-stem models produce vocals, drums, bass, and other; `htdemucs_6s` adds guitar and piano. Demucs runs on CPU and downloads model weights on first use. The upstream Demucs repository is no longer actively maintained.

Audio Separator is an experimental CPU-only engine backed by `python-audio-separator` and a curated set of public UVR models. It produces vocals and instrumental (`other`) stems. The processor pins `audio-separator[cpu]==0.24.0`, the newest release compatible with the existing PyTorch 2.0/TensorFlow 2.12 stack; newer releases require PyTorch 2.3+. Model weights download on first use. Heavier RoFormer and MDX23C models are intentionally not exposed yet because CPU inference can exceed the job timeout on full-length songs.

Separation models are defined by small registries per layer: `workers/audio-processor/src/separation_models.py`, `workers/audio-worker/src/separation-models.ts`, `apps/api/src/lib/separation-models.ts`, and `apps/web/src/services/separation-models.ts`. Adding a model there exposes it end to end; adding a new engine also requires a runner in `workers/audio-processor/src/audio.py`.

Per-track chord recognition runs in the Python processor with the MIT-licensed lv-chordia ONNX artifacts and is persisted per file object. See [docs/chord-recognition.md](docs/chord-recognition.md) for the pipeline, license and benchmark results.

Lyrics are detected from the vocals stem produced by the project's existing separation model, then transcribed with local faster-whisper ASR and stored with timed segments. The right-side workspace panel synchronizes them with chords and offers guitar/piano diagrams. See [docs/lyrics-and-chords.md](docs/lyrics-and-chords.md).

### 1) Start infrastructure

```bash
cp .env.example .env
docker compose up -d
```

Services: Postgres (`5432`), Redis (`6379`), S3-compatible storage (`9000`, console `9001`), Audio Worker, and private Audio Processor.
Replace `PROCESSOR_API_TOKEN` in `.env` with a random value before starting the services.
The root `.env` uses Compose service names for the worker's PostgreSQL and Redis connections. The host-run API uses `apps/api/.env`, whose example uses `localhost`.

### 2) Run API

```bash
cd apps/api
cp .env.example .env
npm install
npm run dev
```

Health check: `GET http://localhost:3000/health`

Apply database migrations:

```bash
npm run migrate
```

Run API unit tests:

```bash
npm test
```

Run API tests with coverage (integration tests against a disposable Postgres need `TEST_DATABASE_URL`):

```bash
npm run test:coverage
```

### API endpoints

Auth:

- `POST /api/auth/register`
- `POST /api/auth/verify-email`
- `POST /api/auth/login`
- `POST /api/auth/refresh`
- `POST /api/auth/app/refresh` (app clients only; body refresh token)
- `POST /api/auth/device/start`
- `POST /api/auth/device/approve`
- `POST /api/auth/device/token`
- `DELETE /api/auth/account`
- `POST /api/auth/logout`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `GET /api/auth/me`
- `POST /api/auth/two-factor/totp/setup`
- `POST /api/auth/two-factor/totp/confirm`
- `POST /api/auth/two-factor/totp/disable`

Projects, uploads and files:

- `POST /api/uploads/source`
- `POST /api/uploads/:fileId/complete`
- `POST /api/projects`
- `GET /api/projects`
- `GET /api/projects/:projectId`
- `PATCH /api/projects/:projectId/playback-preferences`
- `GET /api/files/:fileId/url`
- `GET /api/files/:fileId/waveform`

Jobs:

- `GET /api/projects/:projectId/jobs`
- `POST /api/projects/:projectId/separation-jobs`
- `GET /api/jobs/:jobId`

Timeline and export:

- `GET /api/projects/:projectId/timeline` (current version with markers and guide cues)
- `GET /api/projects/:projectId/timeline/versions?limit=` (version history)
- `POST /api/projects/:projectId/timeline` (creates an immutable version and makes it current)
- `PUT /api/projects/:projectId/timeline/current` (selects an existing version)
- `POST /api/projects/:projectId/export` (creates a `render_export` job, returns the job)
- `GET /api/projects/:projectId/exports/latest` (latest export summary, null when none)
- `GET /exports/:exportId/url` (short-lived signed download URL, `410` when expired)

Timeline payloads (versions are immutable: edits create a new version):

- `POST .../timeline` body: `{ source?, bpmMode?, bpm?, beatOffsetMs?, timeSignatureNum?, timeSignatureDen?, tempoMap?, clickSettings?, markers?, guideCues? }`
  - `source`: `manual|auto|hybrid` (default `manual`); `bpmMode`: `fixed|auto_map` (default `fixed`; `fixed` requires `bpm`, `auto_map` requires `tempoMap`).
  - `bpm`: 40..240; `beatOffsetMs`: -60000..60000; time signature 1..16.
  - `tempoMap`: `[{ positionMs, bpm, timeSignatureNum?, timeSignatureDen? }]` (max 1000).
  - `clickSettings`: `{ timbre: click|beep|wood, subdivision: 1|2|4, accent: boolean, countInBars: 0..4 }`.
  - `markers`: `[{ label, positionMs, bar?, beat?, color?, sortOrder? }]` (max 500).
  - `guideCues`: `[{ trackId, cueAssetId, startMs, gainDb? }]` (max 500; the track must be a guide track of the project and the asset active).
- `PUT .../timeline/current` body: `{ timelineVersionId }`.
- `GET .../timeline` returns `{ id, projectId, versionNumber, source, bpmMode, bpm, beatOffsetMs, timeSignatureNum, timeSignatureDen, tempoMap, clickSettings, createdAt, markers[], guideCues[] }`.
- `GET .../timeline/versions?limit=` returns version summaries (no markers/cues), newest first.

Lyrics:

- `GET /api/projects/:projectId/lyrics`
- `PUT /api/projects/:projectId/lyrics`
- `POST /api/projects/:projectId/lyrics-analysis`

Recorded tracks:

- `POST /api/projects/:projectId/recorded-tracks/uploads`
- `POST /api/projects/:projectId/recorded-tracks/:fileId/complete`
- `PATCH /api/tracks/:trackId`
- `DELETE /api/tracks/:trackId`
- `POST /api/files/:fileId/waveform`

System:

- `GET /api/system/logs` (opt-in viewer)
- `POST /api/system/logs/client`

Health: `GET /health`.

Auth QA handoff: [`docs/auth-validation.md`](docs/auth-validation.md)

### 3) Run Web

```bash
cd apps/web
cp .env.example .env
npm install
npm run dev
```

### 4) Worker (Docker)

```bash
docker compose up --build -d audio-processor audio-worker
```

The worker communicates with the processor over the Compose network; the Docker daemon socket is not mounted into the worker. Processor requests have a bounded runtime and BullMQ retries transient failures three times.

## Core Job Pipeline

`uploaded -> separating -> analyzing -> ready -> rendering -> done | failed`

- Idempotent jobs, versioned artifacts by `project/version/job`, per-user isolation.

## Tests and CI

- API: Vitest (unit, route, and integration against a disposable Postgres).
- Web: Vitest (jsdom).
- Worker: Node test runner.
- Processor: Python unittest.
- CI (GitHub Actions): lint, `npm audit` (fails on high), coverage, Docker image builds, and a PostgreSQL service for the API integration tests. See [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Data Model

See [`docs/data-model.md`](docs/data-model.md).

## AI Team Operating Context

- Team protocol and agent roles: [`docs/ai-team-protocol.md`](docs/ai-team-protocol.md)
- Project technical context (living): [`.ai-team/context/project-context.md`](.ai-team/context/project-context.md)

## Local Assets (reference)

- Guide/click samples at `C:\Users\Lucas\Music\Click and Guide RavenSamples\Click and Guide RavenSamples` are reference only: they are NOT committed or bundled (license pending). The click is synthesized and `cue_assets` is ready for user-provided samples later.
