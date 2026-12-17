# Audio Worker

BullMQ-based audio separation worker for Stem VS Studio. The Node.js worker consumes separation jobs from Redis, updates job state in Postgres, and invokes the Python/Spleeter processor.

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

- Python processor entrypoint:

```bash
python -m src.process_job --payload "<json string>"
```

## Processing Flow

1. Node worker consumes a BullMQ `audio`/`separate` job.
2. Node marks the job as `running` in Postgres (idempotent) and calls the Python processor.
3. Python loads config from environment variables, validates payload/job, and downloads the source audio from S3-compatible storage.
4. Python marks the source `file_objects.upload_status` as `uploaded` after successful download verification.
5. Python runs Spleeter (`spleeter:2stems|4stems|5stems`) and uploads generated WAV stems to:
   `users/{userId}/projects/{projectId}/stems/{jobId}/{stem}.wav`
6. Python upserts `file_objects` and `tracks` (`type='stem'`) rows, then marks job `succeeded` and project `ready`.
7. On failure, Python marks job `failed` with `error_code`/`error_message` and `finished_at`, and marks the project `failed`.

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
- `PYTHON_BIN` (optional, defaults to `python`)

## Local Run (Node + Python)

Prerequisites:
- Node.js 20+
- Python 3.11+
- FFmpeg available on PATH (required by Spleeter/audio tooling)
- Access to Postgres, Redis, and S3-compatible storage

Install Node dependencies:

```bash
npm install
```

Install Python dependencies:

```bash
python -m pip install -r requirements.txt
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

## Manual Python Processor Invocation

```bash
python -m src.process_job --payload "{\"jobId\":\"...\",\"projectId\":\"...\",\"userId\":\"...\",\"sourceObjectKey\":\"users/.../source/file.wav\",\"model\":\"2stems\"}"
```

## Notes

- The worker does not create database schemas; migrations are managed by the API.
- The processor assumes `file_objects.upload_status` exists (`pending`/`uploaded`) as described by the project contract.
- Docker daemon is not required for local syntax checks; container runtime validation should be performed when Docker is available.
