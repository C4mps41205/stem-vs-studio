# Audio Worker

BullMQ-based audio separation worker for Stem VS Studio. The Node.js worker consumes separation jobs from Redis, updates job state in Postgres, and invokes the audio-processor Docker service for Python/Spleeter processing.

## Contract

- Queue name: `audio`
- Job name: `separate`
- Job payload:

```json
{
  "jobId": "uuid",
  "projectId": "uuid",
  "userId": "uuid",
  "sourceObjectKey": "users/{userId}/projects/{projectId}/source/{fileName}",
  "model": "2stems | 4stems | 5stems"
}
```

- Python processor entrypoint (via Docker):

```bash
docker exec svs-audio-processor python -m src.process_job --payload "<json string>"
```

## Processing Flow

1. Node worker consumes a BullMQ `audio`/`separate` job.
2. Node marks the job as `running` in Postgres (idempotent) and invokes the `audio-processor` Docker service via `docker exec` with the job payload.
3. The `audio-processor` downloads the source audio from S3-compatible storage, validates the payload/job, and runs Spleeter (`spleeter:2stems|4stems|5stems`).
4. The `audio-processor` uploads generated WAV stems to `users/{userId}/projects/{projectId}/stems/{jobId}/{stem}.wav`.
5. The `audio-processor` upserts `file_objects` and `tracks` (`type='stem'`) rows, then marks job `succeeded` and project `ready` in Postgres.
6. The Node worker receives the exit code and marks the job `succeeded` or `failed` accordingly.
7. On failure, the `audio-processor` marks job `failed` with `error_code`/`error_message` and `finished_at`, and marks the project `failed`.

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

## Local Run (Node worker + Docker audio-processor)

Prerequisites:
- Node.js 20+
- Docker Desktop (or Docker engine) to run the `audio-processor` service
- FFmpeg available on PATH (required by Spleeter/audio tooling) — only needed on the host if running the audio-processor outside Docker
- Access to Postgres, Redis, and S3-compatible storage (docker-compose provides these)

Install Node dependencies:

```bash
npm install
```

Run the worker (development):

```bash
npm run dev
```

Build and run (production-style):

```bash
npm run build
npm run start
```

## Manual Processor Invocation (via Docker)

```bash
docker exec svs-audio-processor python -m src.process_job --payload "{\"jobId\":\"...\",\"projectId\":\"...\",\"userId\":\"...\",\"sourceObjectKey\":\"users/.../source/file.wav\",\"model\":\"2stems\"}"
```

## Notes

- The worker does not create database schemas; migrations are managed by the API.
- The processor assumes `file_objects.upload_status` exists (`pending`/`uploaded`) as described by the project contract.
- Docker daemon is required to run the `audio-processor` service for audio separation.
