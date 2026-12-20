import "dotenv/config";
import { Queue, UnrecoverableError, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { Pool } from "pg";
import { getQueueRecoveryRows, markJobFailed, markJobRunning, markJobSucceeded } from "./db.js";
import { requestAudioProcessor, type SeparationPayload } from "./processor-client.js";

const QUEUE_NAME = "audio";
const JOB_NAME = "separate";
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
    (v.model === "2stems" || v.model === "4stems" || v.model === "5stems")
  );
}

function getJobId(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const jobId = (value as Record<string, unknown>).jobId;
  return typeof jobId === "string" && UUID_PATTERN.test(jobId) ? jobId : undefined;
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

async function recoverJobs(pool: Pool, queue: Queue, staleRunningSeconds: number): Promise<void> {
  const rows = await getQueueRecoveryRows(pool, staleRunningSeconds);
  for (const row of rows) {
    if (row.status === "running") {
      await markJobFailed(
        pool,
        { jobId: row.id, projectId: row.project_id },
        "worker_lost",
        "The worker did not complete this job before its recovery deadline."
      );
      log("stale_job_failed", { jobId: row.id, projectId: row.project_id });
      continue;
    }

    const payload: unknown = {
      jobId: row.id,
      projectId: row.project_id,
      userId: row.user_id,
      sourceObjectKey: row.source_object_key,
      model: row.model,
    };
    if (!isPayload(payload) || row.upload_status !== "uploaded") {
      await markJobFailed(
        pool,
        { jobId: row.id, projectId: row.project_id },
        "invalid_job_record",
        "The queued job has no valid project, uploaded source, or separation model."
      );
      log("invalid_queued_job_failed", { jobId: row.id, projectId: row.project_id });
      continue;
    }

    const existing = await queue.getJob(payload.jobId);
    if (existing) {
      const state = await existing.getState();
      if (!["completed", "failed"].includes(state)) continue;
      await existing.remove();
    }
    await queue.add(JOB_NAME, payload, { jobId: payload.jobId });
    log("queued_job_recovered", { jobId: payload.jobId, projectId: payload.projectId });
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

  const worker = new Worker(QUEUE_NAME, async (job) => processSeparationJob(pool, job), {
    connection,
    concurrency,
    lockDuration: timeoutMs + 60_000,
    maxStalledCount: 1,
  });

  worker.on("ready", () => {
    log("worker_ready", { queue: QUEUE_NAME, concurrency });
  });
  worker.on("error", (err) => {
    log("worker_error", { error: err.message });
  });
  worker.on("failed", (job, err) => {
    log("bullmq_job_failed", { bullmqJobId: job?.id, name: job?.name, error: err.message });
    if (
      job &&
      isPayload(job.data) &&
      (err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1))
    ) {
      void markJobFailed(pool, job.data, "processor_failed", err.message).catch((failure) => {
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
