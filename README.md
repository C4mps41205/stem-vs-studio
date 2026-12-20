# Stem VS Studio

SaaS for audio stem separation and Virtual Sound (VS) creation, inspired by Moises Studio.

## Status
- Phase: Auth, project upload, separation jobs, and timeline editor foundation implemented; processing pipeline is being validated.
- Tracking: GitHub Issues (see repo issues).

## Product Goal (MVP)
- Upload audio (max 100 MB).
- Separate stems with Spleeter (`2stems`, `4stems`, `5stems`).
- Detect tempo/grid and support manual fixed-BPM workflow.
- Build a simple VS timeline (click + guide cues) with drag/snap editing.
- Export ZIP (stems + click + guide, WAV 48 kHz / 24-bit).

## Confirmed Technical Decisions
- Frontend: Vue 3 + TypeScript.
- Backend: Node.js (TypeScript).
- Database: PostgreSQL.
- Queue: Redis + BullMQ.
- Audio worker: Node.js/TypeScript + BullMQ; Python 3.10 processor in Docker (Spleeter + TensorFlow + FFmpeg).
- Storage: S3-compatible (MinIO local / S3 prod) with signed URLs.
- Auth: multi-user (email/password, email verification, strong password, password reset, optional TOTP 2FA + recovery codes).
- Limits (MVP): 100 MB upload, 1 active job per user (extra jobs queued).
- Language policy: **everything in the project/code/docs is in English**.

## Architecture (high level)
- `apps/web` (Vue/TS): library + editor UI (mixer, timeline, inspector).
- `apps/api` (Node/TS): auth, projects, timeline, jobs, exports, signed URLs.
- `workers/audio-worker` (Node/TypeScript): BullMQ queue consumer and PostgreSQL state transitions.
- `workers/audio-processor` (Python): Spleeter processing and S3-compatible file transfer over a private HTTP API.
- `PostgreSQL`: source of truth. `Redis/BullMQ`: job orchestration. `S3`: artifacts.

## Repository Layout
- `apps/web` - Vue 3 + TypeScript web app (Vite)
- `apps/api` - Node.js + TypeScript API (Express)
- `workers/audio-worker` - Node.js/TypeScript BullMQ worker
- `workers/audio-processor` - Python Spleeter HTTP processor
- `docs/` - product/engineering docs
- `.ai-team/` - AI team protocol, context, and agent roles

## Getting Started (local)
### Prerequisites
- Node.js >= 20, npm
- Docker + Docker Compose

### 0) Development tooling (lint/format)
One ESLint + Prettier standard shared by web, API and worker:
```bash
npm install        # root tooling only
npm run lint       # ESLint over apps/ and workers/
npm run format     # Prettier write
npm run format:check
```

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

Auth endpoints:
- `POST /api/auth/register`
- `POST /api/auth/verify-email`
- `POST /api/auth/login`
- `POST /api/auth/refresh`
- `POST /api/auth/logout`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `GET /api/auth/me`
- `POST /api/auth/two-factor/totp/setup`
- `POST /api/auth/two-factor/totp/confirm`
- `POST /api/auth/two-factor/totp/disable`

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

## Data Model (draft)
See [`docs/data-model.md`](docs/data-model.md).

## AI Team Operating Context
- Team protocol and agent roles: [`docs/ai-team-protocol.md`](docs/ai-team-protocol.md)
- Project technical context (living): [`.ai-team/context/project-context.md`](.ai-team/context/project-context.md)

## Local Assets (reference)
- Guide/click samples available at: `C:\Users\Lucas\Music\Click and Guide RavenSamples\Click and Guide RavenSamples` (license must be validated before bundling/distributing).
