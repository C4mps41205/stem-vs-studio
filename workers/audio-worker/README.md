# Audio Worker

BullMQ-based audio worker for Stem VS Studio. The Node.js worker consumes audio jobs from Redis, owns job state in Postgres, and calls the internal audio-processor HTTP service for Python processing (Spleeter separation and faster-whisper lyrics transcription).

## Contract

- Queue name: `audio`
- Job names: `separate`, `transcribe_lyrics`
- Separation payload:

```json
{
  "jobId": "uuid",
  "projectId": "uuid",
  "userId": "uuid",
  "sourceObjectKey": "users/{userId}/projects/{projectId}/source/{fileName}",
  "model": "2stems | 4stems | 5stems"
}
```

- Lyrics transcription payload:

```json
{
  "jobId": "uuid",
  "projectId": "uuid",
  "userId": "uuid",
  "sourceObjectKey": "users/{userId}/projects/{projectId}/source/{fileName}",
  "vocalsObjectKey": "users/{userId}/projects/{projectId}/stems/{jobId}/vocals.wav | null"
}
```

- Processor endpoints: `POST http://audio-processor:8000/v1/jobs/separate` and `POST http://audio-processor:8000/v1/jobs/transcribe`
- The endpoints are not published to the host and require the shared `PROCESSOR_API_TOKEN`.

## Processing Flow

### Separation (`separate`)

1. Node worker consumes a BullMQ `audio`/`separate` job.
2. Node validates the job/project/source relationship and marks the job `running` and project `processing` in Postgres.
3. Node posts the validated payload to the private processor endpoint; no Docker CLI or daemon socket is mounted in the worker.
4. The processor downloads the source from S3-compatible storage, runs Spleeter (`spleeter:2stems|4stems|5stems`) with a configured timeout, uploads each non-empty WAV, and returns object metadata.
5. Node validates the returned stems and atomically upserts `file_objects` and `tracks`, then marks the job `succeeded` and project `ready`.
6. BullMQ retries transient failures three times with exponential backoff. The Node worker marks the job and project `failed` after a permanent error or exhausted retries.
7. Stem keys are deterministic per job, so a retry safely overwrites the same objects instead of creating duplicates.

### Lyrics transcription (`transcribe_lyrics`)

1. Node consumes the job and validates in one transaction that the job, project, uploaded source file, and (when present) vocals stem all match the payload.
2. Node marks the job `running` and calls the processor with the same payload.
3. The processor downloads the vocals stem when provided (otherwise the source mix), runs faster-whisper on CPU with int8 quantization, and returns `{ language, segments: [{ startMs, endMs, text }], text }`.
4. Node validates the response and upserts `project_lyrics` (`content`, `language`, `source='ai'`, `segments_json`) in the same transaction that marks the job `succeeded`. The upsert is idempotent, so retries overwrite the same row.
5. Transcription failures do not change the project's separation status; the job is marked `failed` after a permanent error or exhausted retries.

## Environment Variables

Copy `.env.example` and set real values:

- `DATABASE_URL` (required)
- `REDIS_URL` (required)
- `S3_ENDPOINT` (required)
- `S3_REGION` (required)
- `S3_BUCKET` (required)
- `S3_ACCESS_KEY_ID` (required)
- `S3_SECRET_ACCESS_KEY` (required)
- `S3_FORCE_PATH_STYLE` (`true` for MinIO/local S3-compatible storage)
- `WORKER_CONCURRENCY` (integer >= 1)
- `PROCESSOR_URL` (internal service URL)
- `PROCESSOR_API_TOKEN` (shared secret; set a unique random value)
- `PROCESSOR_TIMEOUT_SECONDS` (positive integer; bounds Spleeter processing)

## Local Run

Prerequisites:
- Node.js 20+
- Docker Desktop (or Docker engine)
- A random `PROCESSOR_API_TOKEN` in the root `.env` file (copy `.env.example` and replace the placeholder)
- Access to Postgres, Redis, and S3-compatible storage (Docker Compose provides these)

Build and start the services:

```bash
docker compose up --build -d
```

The processor is reachable only over the Compose network. Its HTTP port is not exposed on the host.

Run the worker locally for development, if needed:

```bash
npm run dev
```

Build and run (production-style):

```bash
npm run build
npm run start
```

## Processor Health Check

```bash
docker compose ps
docker compose exec audio-worker node -e "fetch('http://audio-processor:8000/health').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1) })"
```

## Notes

- The worker does not create database schemas; migrations are managed by the API.
- Database updates are committed in one transaction after every stem upload succeeds.
- Processor requests require a bearer token; never commit the local `.env` file.
