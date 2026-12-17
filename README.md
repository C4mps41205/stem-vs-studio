# Stem VS Studio

SaaS for audio stem separation and Virtual Sound (VS) creation, inspired by Moises Studio.

## Status
- Phase: Discovery / MVP planning (no application code yet).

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
- Audio worker: Python in Docker (Spleeter + librosa + FFmpeg).
- Storage: S3-compatible (MinIO local / S3 prod) with signed URLs.
- Auth: multi-user (email/password, email verification, strong password, password reset, optional TOTP 2FA + recovery codes).
- Limits (MVP): 100 MB upload, 1 active job per user (extra jobs queued).
- Language policy: **everything in the project/code/docs is in English**.

## Architecture (high level)
- `apps/web` (Vue/TS): library + editor UI (mixer, timeline, inspector).
- `apps/api` (Node/TS): auth, projects, timeline, jobs, exports, signed URLs.
- `workers/audio-worker` (Python): separation, tempo analysis, render/export.
- `PostgreSQL`: source of truth. `Redis/BullMQ`: job orchestration. `S3`: artifacts.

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
