# Audio Worker

BullMQ-based audio separation worker for Stem VS Studio. The Node.js worker consumes separation jobs from Redis, owns job and track state in Postgres, and calls the internal audio-processor HTTP service for Python/Spleeter, Demucs, or Audio Separator processing.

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
  "model": "2stems | 4stems | 5stems | htdemucs | htdemucs_ft | htdemucs_6s | hdemucs_mmi | mdx | mdx_extra | mdx_q | mdx_extra_q | as_mdxnet_voc_ft | as_mdxnet_inst_hq_3 | as_kim_vocal_1 | as_vr_vocal_4"
}
```

- Processor endpoint: `POST http://audio-processor:8000/v1/jobs/separate`
- The endpoint is not published to the host and requires the shared `PROCESSOR_API_TOKEN`.

## Processing Flow

1. Node worker consumes a BullMQ `audio`/`separate` job.
2. Node validates the job/project/source relationship and marks the job `running` and project `processing` in Postgres.
3. Node posts the validated payload to the private processor endpoint; no Docker CLI or daemon socket is mounted in the worker.
4. The processor downloads the source from S3-compatible storage, runs the selected Spleeter, Demucs, or Audio Separator model with a configured timeout, uploads each non-empty WAV, and returns object metadata.
5. Node validates the returned stems and atomically upserts `file_objects` and `tracks`, then marks the job `succeeded` and project `ready`.
6. BullMQ retries transient failures three times with exponential backoff. The Node worker marks the job and project `failed` after a permanent error or exhausted retries.
7. Stem keys are deterministic per job, so a retry safely overwrites the same objects instead of creating duplicates.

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
- `PROCESSOR_TIMEOUT_SECONDS` (positive integer; bounds separation processing)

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
- Demucs is an experimental CPU-only alternative. Four-stem Demucs models produce vocals, drums, bass, and other; `htdemucs_6s` also produces guitar and piano. Demucs downloads its model weights on first use; expect longer processing times than Spleeter.
- Audio Separator is an experimental CPU-only engine using curated public UVR models. It produces vocals and instrumental (`other`) stems and downloads model weights on first use. The processor pins `audio-separator==0.24.0` to stay compatible with the existing PyTorch/TensorFlow stack.
- Separation model metadata is centralized in `src/separation-models.ts`; keep it in sync with the API and audio processor registries when adding a model.
- `analyze_chords` jobs call the processor's `/v1/analyze/chords` endpoint and persist results in `chord_analyses`, keyed by file object and model.
- `transcribe_lyrics` jobs call `/v1/analyze/lyrics` (Spleeter vocal isolation when needed + faster-whisper) and persist timed segments in `project_lyrics`.
