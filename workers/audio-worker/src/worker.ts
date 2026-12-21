import "dotenv/config";
import { Queue, UnrecoverableError, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { Pool } from "pg";
import {
  getQueueRecoveryRows,
  getStemsForExport,
  getTimelineVersionForExport,
  markChordJobRunning,
  markChordJobSucceeded,
  markExportJobSucceeded,
  markLyricsJobRunning,
  markLyricsJobSucceeded,
  markJobFailed,
  markJobRunning,
  markJobSucceeded,
  markTempoJobRunning,
  markTempoJobSucceeded,
} from "./db.js";
import {
  requestAudioProcessor,
  requestChordAnalysis,
  requestLyricsAnalysis,
  requestRenderExport,
  requestTempoAnalysis,
  type ChordAnalysisPayload,
  type LyricsAnalysisPayload,
  type RenderExportPayload,
  type SeparationPayload,
  type TempoAnalysisPayload,
} from "./processor-client.js";
import { isSeparationModel } from "./separation-models.js";

const QUEUE_NAME = "audio";
const JOB_NAME = "separate";
const TEMPO_JOB_NAME = "analyze_tempo";
const CHORD_JOB_NAME = "analyze_chords";
const LYRICS_JOB_NAME = "transcribe_lyrics";
const RENDER_EXPORT_JOB_NAME = "render_export";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseConcurrency(raw: string | undefined): number {
  const value = Number(raw ?? "1");
  if (!Number.isInteger(value) || value < 1) {
    throw new Error("WORKER_CONCURRENCY must be an integer >= 1");
  }
  return value;
}

function log(event: string, fields: Record<string, unknown> = {}): void {
  // The worker has no pino dependency; this is its logger sink.
  process.stdout.write(
    `${JSON.stringify({
      ts: new Date().toISOString(),
      service: "audio-worker",
      event,
      ...fields,
    })}\n`
  );
}

function isPayload(value: unknown): value is SeparationPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.jobId === "string" &&
    UUID_PATTERN.test(v.jobId) &&
    typeof v.projectId === "string" &&
    UUID_PATTERN.test(v.projectId) &&
    typeof v.userId === "string" &&
    UUID_PATTERN.test(v.userId) &&
    typeof v.sourceObjectKey === "string" &&
    v.sourceObjectKey.trim().length > 0 &&
    isSeparationModel(v.model)
  );
}

function getJobId(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const jobId = (value as Record<string, unknown>).jobId;
  return typeof jobId === "string" && UUID_PATTERN.test(jobId) ? jobId : undefined;
}

function isTempoPayload(value: unknown): value is TempoAnalysisPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.jobId === "string" &&
    UUID_PATTERN.test(v.jobId) &&
    typeof v.projectId === "string" &&
    UUID_PATTERN.test(v.projectId) &&
    typeof v.userId === "string" &&
    UUID_PATTERN.test(v.userId) &&
    typeof v.sourceObjectKey === "string" &&
    v.sourceObjectKey.trim().length > 0
  );
}

function isChordPayload(value: unknown): value is ChordAnalysisPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.jobId === "string" &&
    UUID_PATTERN.test(v.jobId) &&
    typeof v.projectId === "string" &&
    UUID_PATTERN.test(v.projectId) &&
    typeof v.userId === "string" &&
    UUID_PATTERN.test(v.userId) &&
    typeof v.sourceObjectKey === "string" &&
    v.sourceObjectKey.trim().length > 0 &&
    typeof v.fileObjectId === "string" &&
    UUID_PATTERN.test(v.fileObjectId) &&
    (v.stemKind === null || typeof v.stemKind === "string") &&
    typeof v.trackName === "string" &&
    v.trackName.trim().length > 0
  );
}

function isLyricsPayload(value: unknown): value is LyricsAnalysisPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.jobId === "string" &&
    UUID_PATTERN.test(v.jobId) &&
    typeof v.projectId === "string" &&
    UUID_PATTERN.test(v.projectId) &&
    typeof v.userId === "string" &&
    UUID_PATTERN.test(v.userId) &&
    typeof v.sourceObjectKey === "string" &&
    v.sourceObjectKey.trim().length > 0 &&
    typeof v.vocalsObjectKey === "string" &&
    v.vocalsObjectKey.trim().length > 0 &&
    typeof v.vocalsFileId === "string" &&
    UUID_PATTERN.test(v.vocalsFileId) &&
    (v.separationModel === null || typeof v.separationModel === "string") &&
    typeof v.sourceFileId === "string" &&
    UUID_PATTERN.test(v.sourceFileId)
  );
}

function isRenderExportPayload(value: unknown): value is RenderExportPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.jobId === "string" &&
    UUID_PATTERN.test(v.jobId) &&
    typeof v.projectId === "string" &&
    UUID_PATTERN.test(v.projectId) &&
    typeof v.userId === "string" &&
    UUID_PATTERN.test(v.userId) &&
    typeof v.timelineVersionId === "string" &&
    UUID_PATTERN.test(v.timelineVersionId)
  );
}

async function processSeparationJob(pool: Pool, job: Job): Promise<void> {
  const payload = isPayload(job.data) ? job.data : undefined;
  try {
    if (job.name !== JOB_NAME) {
      throw new UnrecoverableError(`Unsupported job name: ${job.name}`);
    }
    if (!payload) {
      throw new UnrecoverableError("Invalid separation job payload");
    }

    log("job_received", {
      queue: QUEUE_NAME,
      jobName: job.name,
      bullmqJobId: job.id,
      jobId: payload.jobId,
    });
    const started = await markJobRunning(pool, payload);
    if (!started) {
      log("job_already_succeeded", { jobId: payload.jobId });
      return;
    }
    const output = await requestAudioProcessor(payload, {
      url: requireEnv("PROCESSOR_URL"),
      token: requireEnv("PROCESSOR_API_TOKEN"),
      timeoutMs: parsePositiveInteger(process.env.PROCESSOR_TIMEOUT_SECONDS, 900) * 1000 + 300_000,
      bucket: requireEnv("S3_BUCKET"),
    });
    await markJobSucceeded(pool, payload, output);
    log("job_succeeded", { jobId: payload.jobId, projectId: payload.projectId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const terminal =
      error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const failedJobId = payload?.jobId ?? getJobId(job.data);
    if (terminal) {
      if (failedJobId) {
        await markJobFailed(
          pool,
          { jobId: failedJobId, projectId: payload?.projectId },
          "processor_failed",
          message
        );
      }
      log("job_failed", {
        bullmqJobId: job.id,
        jobId: failedJobId,
        projectId: payload?.projectId,
        error: message.slice(0, 1000),
      });
    } else {
      log("job_retrying", {
        jobId: failedJobId,
        projectId: payload?.projectId,
        failedAttempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 1,
        error: message.slice(0, 1000),
      });
    }
    throw error;
  }
}

async function processTempoJob(pool: Pool, job: Job): Promise<void> {
  const payload = isTempoPayload(job.data) ? job.data : undefined;
  try {
    if (!payload) {
      throw new UnrecoverableError("Invalid tempo analysis job payload");
    }

    log("tempo_job_received", {
      queue: QUEUE_NAME,
      jobName: job.name,
      bullmqJobId: job.id,
      jobId: payload.jobId,
    });
    const started = await markTempoJobRunning(pool, payload);
    if (!started) {
      log("tempo_job_already_succeeded", { jobId: payload.jobId });
      return;
    }
    const output = await requestTempoAnalysis(payload, {
      url: requireEnv("PROCESSOR_URL"),
      token: requireEnv("PROCESSOR_API_TOKEN"),
      timeoutMs: parsePositiveInteger(process.env.PROCESSOR_TIMEOUT_SECONDS, 900) * 1000 + 300_000,
    });
    await markTempoJobSucceeded(pool, payload, output);
    log("tempo_job_succeeded", {
      jobId: payload.jobId,
      projectId: payload.projectId,
      bpm: output.bpm,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const terminal =
      error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const failedJobId = payload?.jobId ?? getJobId(job.data);
    if (terminal) {
      if (failedJobId) {
        await markJobFailed(
          pool,
          { jobId: failedJobId, projectId: payload?.projectId },
          "tempo_analysis_failed",
          message,
          { touchProject: false }
        );
      }
      log("tempo_job_failed", {
        bullmqJobId: job.id,
        jobId: failedJobId,
        projectId: payload?.projectId,
        error: message.slice(0, 1000),
      });
    } else {
      log("tempo_job_retrying", {
        jobId: failedJobId,
        projectId: payload?.projectId,
        failedAttempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 1,
        error: message.slice(0, 1000),
      });
    }
    throw error;
  }
}

async function processChordJob(pool: Pool, job: Job): Promise<void> {
  const payload = isChordPayload(job.data) ? job.data : undefined;
  try {
    if (!payload) {
      throw new UnrecoverableError("Invalid chord analysis job payload");
    }

    log("chord_job_received", {
      queue: QUEUE_NAME,
      jobName: job.name,
      bullmqJobId: job.id,
      jobId: payload.jobId,
    });
    const started = await markChordJobRunning(pool, payload);
    if (!started) {
      log("chord_job_already_succeeded", { jobId: payload.jobId });
      return;
    }
    const output = await requestChordAnalysis(payload, {
      url: requireEnv("PROCESSOR_URL"),
      token: requireEnv("PROCESSOR_API_TOKEN"),
      timeoutMs: parsePositiveInteger(process.env.PROCESSOR_TIMEOUT_SECONDS, 900) * 1000 + 300_000,
    });
    await markChordJobSucceeded(pool, payload, output);
    log("chord_job_succeeded", {
      jobId: payload.jobId,
      projectId: payload.projectId,
      fileObjectId: payload.fileObjectId,
      chords: output.chords.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const terminal =
      error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const failedJobId = payload?.jobId ?? getJobId(job.data);
    if (terminal) {
      if (failedJobId) {
        await markJobFailed(
          pool,
          { jobId: failedJobId, projectId: payload?.projectId },
          "chord_analysis_failed",
          message,
          { touchProject: false }
        );
      }
      log("chord_job_failed", {
        bullmqJobId: job.id,
        jobId: failedJobId,
        projectId: payload?.projectId,
        error: message.slice(0, 1000),
      });
    } else {
      log("chord_job_retrying", {
        jobId: failedJobId,
        projectId: payload?.projectId,
        failedAttempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 1,
        error: message.slice(0, 1000),
      });
    }
    throw error;
  }
}

async function processLyricsJob(pool: Pool, job: Job): Promise<void> {
  const payload = isLyricsPayload(job.data) ? job.data : undefined;
  try {
    if (!payload) {
      throw new UnrecoverableError("Invalid lyrics transcription job payload");
    }

    log("lyrics_job_received", {
      queue: QUEUE_NAME,
      jobName: job.name,
      bullmqJobId: job.id,
      jobId: payload.jobId,
    });
    const started = await markLyricsJobRunning(pool, payload);
    if (!started) {
      log("lyrics_job_already_succeeded", { jobId: payload.jobId });
      return;
    }
    const output = await requestLyricsAnalysis(payload, {
      url: requireEnv("PROCESSOR_URL"),
      token: requireEnv("PROCESSOR_API_TOKEN"),
      timeoutMs: parsePositiveInteger(process.env.PROCESSOR_TIMEOUT_SECONDS, 900) * 1000 + 300_000,
    });
    await markLyricsJobSucceeded(pool, payload, output);
    log("lyrics_job_succeeded", {
      jobId: payload.jobId,
      projectId: payload.projectId,
      segments: output.segments.length,
      language: output.language,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const terminal =
      error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const failedJobId = payload?.jobId ?? getJobId(job.data);
    if (terminal) {
      if (failedJobId) {
        await markJobFailed(
          pool,
          { jobId: failedJobId, projectId: payload?.projectId },
          "lyrics_transcription_failed",
          message,
          { touchProject: false }
        );
      }
      log("lyrics_job_failed", {
        bullmqJobId: job.id,
        jobId: failedJobId,
        projectId: payload?.projectId,
        error: message.slice(0, 1000),
      });
    } else {
      log("lyrics_job_retrying", {
        jobId: failedJobId,
        projectId: payload?.projectId,
        failedAttempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 1,
        error: message.slice(0, 1000),
      });
    }
    throw error;
  }
}

async function processExportJob(pool: Pool, job: Job): Promise<void> {
  const payload = isRenderExportPayload(job.data) ? job.data : undefined;
  try {
    if (job.name !== RENDER_EXPORT_JOB_NAME) {
      throw new UnrecoverableError(`Unsupported job name: ${job.name}`);
    }
    if (!payload) {
      throw new UnrecoverableError("Invalid render_export job payload");
    }

    log("export_job_received", {
      queue: QUEUE_NAME,
      jobName: job.name,
      bullmqJobId: job.id,
      jobId: payload.jobId,
    });
    const started = await markJobRunning(pool, {
      jobId: payload.jobId,
      projectId: payload.projectId,
      userId: payload.userId,
    });
    if (!started) {
      log("export_job_already_succeeded", { jobId: payload.jobId });
      return;
    }

    const timeline = await getTimelineVersionForExport(
      pool,
      payload.projectId,
      payload.timelineVersionId
    );
    if (!timeline) {
      throw new UnrecoverableError("Timeline version not found for export");
    }

    const stems = await getStemsForExport(pool, payload.projectId);
    if (stems.length === 0) {
      throw new UnrecoverableError("No stems available for export");
    }

    const clickSettings = (timeline.click_settings_json as Record<string, unknown> | null) ?? {};
    const bpm = timeline.bpm ?? 120;
    const tsNum = timeline.time_signature_num ?? 4;
    const tsDen = timeline.time_signature_den ?? 4;
    const durationMs = 900_000; // 15 minutes max
    const bucket = requireEnv("S3_BUCKET");
    const outputObjectKey = `users/${payload.userId}/projects/${payload.projectId}/exports/${payload.jobId}.zip`;

    const processorPayload: RenderExportPayload = {
      jobId: payload.jobId,
      projectId: payload.projectId,
      userId: payload.userId,
      timelineVersionId: payload.timelineVersionId,
      outputObjectKey,
      bucket,
      stems: stems.map((s) => ({
        name: s.name,
        objectKey: s.object_key,
        stemKind: s.stem_kind,
      })),
      click: {
        bpm,
        timeSignatureNum: tsNum,
        timeSignatureDen: tsDen,
        durationMs,
        beatOffsetMs: timeline.beat_offset_ms ?? 0,
        timbre: (clickSettings.timbre as string) ?? "click",
        subdivision: (clickSettings.subdivision as number) ?? 1,
        accent: (clickSettings.accent as boolean) ?? true,
        countInBars: (clickSettings.countInBars as number) ?? 0,
      },
    };

    const output = await requestRenderExport(processorPayload, {
      url: requireEnv("PROCESSOR_URL"),
      token: requireEnv("PROCESSOR_API_TOKEN"),
      timeoutMs: parsePositiveInteger(process.env.PROCESSOR_TIMEOUT_SECONDS, 900) * 1000 + 300_000,
    });

    await markExportJobSucceeded(pool, payload, output);
    log("export_job_succeeded", {
      jobId: payload.jobId,
      projectId: payload.projectId,
      objectKey: output.objectKey,
      sizeBytes: output.sizeBytes,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const terminal =
      error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const failedJobId = payload?.jobId ?? getJobId(job.data);
    if (terminal) {
      if (failedJobId) {
        await markJobFailed(
          pool,
          { jobId: failedJobId, projectId: payload?.projectId },
          "export_render_failed",
          message
        );
      }
      log("export_job_failed", {
        bullmqJobId: job.id,
        jobId: failedJobId,
        projectId: payload?.projectId,
        error: message.slice(0, 1000),
      });
    } else {
      log("export_job_retrying", {
        jobId: failedJobId,
        projectId: payload?.projectId,
        failedAttempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 1,
        error: message.slice(0, 1000),
      });
    }
    throw error;
  }
}

async function recoverJobs(pool: Pool, queue: Queue, staleRunningSeconds: number): Promise<void> {
  const rows = await getQueueRecoveryRows(pool, staleRunningSeconds);
  for (const row of rows) {
    const isTempo = row.type === TEMPO_JOB_NAME;
    const isChord = row.type === CHORD_JOB_NAME;
    const isLyrics = row.type === LYRICS_JOB_NAME;
    const isExport = row.type === RENDER_EXPORT_JOB_NAME;
    if (row.status === "running") {
      await markJobFailed(
        pool,
        { jobId: row.id, projectId: row.project_id },
        "worker_lost",
        "The worker did not complete this job before its recovery deadline.",
        { touchProject: !isTempo && !isChord && !isLyrics && !isExport }
      );
      log("stale_job_failed", { jobId: row.id, projectId: row.project_id });
      continue;
    }

    const base = {
      jobId: row.id,
      projectId: row.project_id,
      userId: row.user_id,
      sourceObjectKey: row.source_object_key,
    };
    const payload: unknown = isTempo
      ? base
      : isChord
        ? {
            ...base,
            fileObjectId: row.file_object_id,
            stemKind: row.stem_kind,
            trackName: row.track_name,
          }
        : isLyrics
          ? {
              ...base,
              vocalsObjectKey: row.vocals_object_key,
              vocalsFileId: row.vocals_file_id,
              separationModel: row.separation_model,
              sourceFileId: row.source_file_id,
            }
          : isExport
            ? { ...base, timelineVersionId: row.timeline_version_id }
            : { ...base, model: row.model };
    const valid = isTempo
      ? isTempoPayload(payload)
      : isChord
        ? isChordPayload(payload)
        : isLyrics
          ? isLyricsPayload(payload)
          : isExport
            ? isRenderExportPayload(payload)
            : isPayload(payload);
    if (!valid || row.upload_status !== "uploaded") {
      await markJobFailed(
        pool,
        { jobId: row.id, projectId: row.project_id },
        "invalid_job_record",
        "The queued job has no valid project, uploaded source, or job payload.",
        { touchProject: !isTempo && !isChord && !isLyrics }
      );
      log("invalid_queued_job_failed", { jobId: row.id, projectId: row.project_id });
      continue;
    }

    const existing = await queue.getJob(row.id);
    if (existing) {
      const state = await existing.getState();
      if (!["completed", "failed"].includes(state)) continue;
      await existing.remove();
    }
    await queue.add(row.type, payload, { jobId: row.id });
    log("queued_job_recovered", { jobId: row.id, projectId: row.project_id });
  }
}

async function main(): Promise<void> {
  const redisUrl = requireEnv("REDIS_URL");
  const databaseUrl = requireEnv("DATABASE_URL");
  const concurrency = parseConcurrency(process.env.WORKER_CONCURRENCY);
  const timeoutMs = parsePositiveInteger(process.env.PROCESSOR_TIMEOUT_SECONDS, 900) * 1000;
  const staleRunningSeconds = Math.ceil((timeoutMs + 600_000) / 1000);

  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const pool = new Pool({ connectionString: databaseUrl, max: Math.max(2, concurrency) });
  const queue = new Queue(QUEUE_NAME, {
    connection: { url: redisUrl },
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 200,
      removeOnFail: 200,
    },
  });

  await recoverJobs(pool, queue, staleRunningSeconds);

  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      if (job.name === TEMPO_JOB_NAME) return processTempoJob(pool, job);
      if (job.name === CHORD_JOB_NAME) return processChordJob(pool, job);
      if (job.name === LYRICS_JOB_NAME) return processLyricsJob(pool, job);
      if (job.name === RENDER_EXPORT_JOB_NAME) return processExportJob(pool, job);
      return processSeparationJob(pool, job);
    },
    {
      connection,
      concurrency,
      lockDuration: timeoutMs + 60_000,
      maxStalledCount: 1,
    }
  );

  worker.on("ready", () => {
    log("worker_ready", { queue: QUEUE_NAME, concurrency });
  });
  worker.on("error", (err) => {
    log("worker_error", { error: err.message });
  });
  worker.on("failed", (job, err) => {
    log("bullmq_job_failed", { bullmqJobId: job?.id, name: job?.name, error: err.message });
    const terminal =
      err instanceof UnrecoverableError || (job?.attemptsMade ?? 0) >= (job?.opts.attempts ?? 1);
    if (!job || !terminal) return;
    if (isPayload(job.data)) {
      void markJobFailed(pool, job.data, "processor_failed", err.message).catch((failure) => {
        log("job_failure_persist_failed", {
          jobId: job.data.jobId,
          error: failure instanceof Error ? failure.message : String(failure),
        });
      });
    } else if (isTempoPayload(job.data)) {
      void markJobFailed(pool, job.data, "tempo_analysis_failed", err.message, {
        touchProject: false,
      }).catch((failure) => {
        log("job_failure_persist_failed", {
          jobId: job.data.jobId,
          error: failure instanceof Error ? failure.message : String(failure),
        });
      });
    } else if (isChordPayload(job.data)) {
      void markJobFailed(
        pool,
        { jobId: job.data.jobId, projectId: job.data.projectId },
        "chord_analysis_failed",
        err.message,
        { touchProject: false }
      ).catch((failure) => {
        log("job_failure_persist_failed", {
          jobId: job.data.jobId,
          error: failure instanceof Error ? failure.message : String(failure),
        });
      });
    } else if (isLyricsPayload(job.data)) {
      void markJobFailed(
        pool,
        { jobId: job.data.jobId, projectId: job.data.projectId },
        "lyrics_transcription_failed",
        err.message,
        { touchProject: false }
      ).catch((failure) => {
        log("job_failure_persist_failed", {
          jobId: job.data.jobId,
          error: failure instanceof Error ? failure.message : String(failure),
        });
      });
    } else if (isRenderExportPayload(job.data)) {
      void markJobFailed(
        pool,
        { jobId: job.data.jobId, projectId: job.data.projectId },
        "export_render_failed",
        err.message
      ).catch((failure) => {
        log("job_failure_persist_failed", {
          jobId: job.data.jobId,
          error: failure instanceof Error ? failure.message : String(failure),
        });
      });
    }
  });

  let recovering = false;
  const recoveryTimer = setInterval(() => {
    if (recovering) return;
    recovering = true;
    void recoverJobs(pool, queue, staleRunningSeconds)
      .catch((error) => {
        log("queue_recovery_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        recovering = false;
      });
  }, 30_000);

  const shutdown = async (signal: string) => {
    log("worker_shutdown", { signal });
    clearInterval(recoveryTimer);
    await worker.close();
    await queue.close();
    await pool.end();
    connection.disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  log("worker_started", { queue: QUEUE_NAME, concurrency });
}

function parsePositiveInteger(raw: string | undefined, fallback: number): number {
  const value = Number(raw ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("PROCESSOR_TIMEOUT_SECONDS must be a positive integer");
  }
  return value;
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  log("worker_fatal", { error: message });
  process.exit(1);
});
