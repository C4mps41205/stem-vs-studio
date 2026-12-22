# Project Context (Living)

## Stack (confirmed)
- Frontend: Vue 3 + TypeScript (`apps/web`)
- Backend: Node.js + TypeScript (`apps/api`)
- Database: PostgreSQL
- Queue: Redis + BullMQ
- Audio worker: Node.js/TypeScript + BullMQ (`workers/audio-worker`)
- Audio processor: Python 3.10 in Docker - Spleeter (Deezer), Demucs (Meta/Facebook), Audio Separator (UVR/Nomad Karaoke), TensorFlow, PyTorch, FFmpeg (`workers/audio-processor`), called over internal HTTP
- Storage: S3-compatible (MinIO dev / S3 prod), signed URLs
- Tooling: one shared ESLint + Prettier standard at the repo root (dev-only `package.json`)
- CI: GitHub Actions - `.github/workflows/ci.yml`, `security.yml`, `images.yml` + Dependabot (`.github/dependabot.yml`); pipeline documented in `docs/ci-cd.md`

## Product Decisions (confirmed)
- Split: Spleeter (`2stems`, `4stems`, `5stems`), Demucs (`htdemucs`, `htdemucs_ft`, `htdemucs_6s`, `hdemucs_mmi`, `mdx`, `mdx_extra`, `mdx_q`, `mdx_extra_q`), and Audio Separator (`as_mdxnet_voc_ft`, `as_mdxnet_inst_hq_3`, `as_kim_vocal_1`, `as_vr_vocal_4`); Demucs and Audio Separator are CPU-only/experimental, and Audio Separator produces vocals plus instrumental (`other`).
- Tempo: fixed BPM+offset+manual markers AND auto downbeat/tempo-map (both editable), versioned timeline JSON as canonical source.
- Chords: per-track lv-chordia ONNX recognition in the Python processor (MIT artifacts, SHA-256 verified), persisted in `chord_analyses` per file object; web shows the sequence synchronized to playback.
- Lyrics: local faster-whisper ASR on the vocals stem from the project's selected separation model (MIT), persisted in `project_lyrics` with word timestamps and separation-model provenance; the right-side panel synchronizes lyrics with chords and offers guitar/piano chord diagrams.
- VS: click track (timbre/subdivision/accent/count-in) + guide cues (EN/PT/ES/FR; sections + dynamic cues); synthesized click and `cue_assets` ready for user-provided samples; drag/snap timeline.
- Export: ZIP, WAV 48 kHz/24-bit (stems + click + guide), signed URL with 7-day expiration. Preview via streaming.
- Auth: multi-user email/password, email verification, strong password, reset, optional TOTP 2FA + recovery codes.
- Limits: 100 MB upload, 1 active job per user (extras queued).
- Language: English-only for code, docs, DB, and identifiers.

## Conventions (initial, to be refined at implementation)
- Monorepo layout: `apps/web`, `apps/api`, `workers/audio-worker`, `docs`, `.ai-team`.
- Branch model: `dev` is the integration branch (code + docs + `.ai-team`); `main` is production and code-only (no README, `docs/`, agents, `opencode.json` or security reports).
- IDs: uuid; timestamps: timestamptz; soft delete where applicable.
- Job states: `uploaded -> separating -> analyzing -> ready -> rendering -> done|failed`.
- Artifacts versioned by `project/version/job`; idempotent jobs; per-user isolation.

## Open Items
- RavenSamples licensing validation before bundling/distribution. Decision: click is synthesized and `cue_assets` is designed to receive user-provided guide samples later; no RavenSamples files are committed or bundled.
- Branching: resolved - `dev` is the integration branch and `main` is the code-only production branch. Feature/fix/docs branches start from `dev` and PR into `dev`; `dev` -> `main` only through a maintainer-approved release PR. Never merge `main` back into `dev` (its clean-up commit would remove docs and agent files).
- Hosting/CI provider: resolved - GitHub Actions; Docker Compose for local infrastructure.
- Export lifecycle: resolved - 7-day expiration, short-lived signed URLs, `410` when expired.
