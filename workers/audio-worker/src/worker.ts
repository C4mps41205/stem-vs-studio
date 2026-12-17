import "dotenv/config";
import { spawn } from "node:child_process";
import { Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { Pool } from "pg";

type SeparationPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  model: "2stems" | "4stems" | "5stems";
};

const QUEUE_NAME = "audio";
const JOB_NAME = "separate";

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
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: "audio-worker",
      event,
      ...fields,
    }),
  );
}

function isPayload(value: unknown): value is SeparationPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.jobId === "string" &&
    typeof v.projectId === "string" &&
    typeof v.userId === "string" &&
    typeof v.sourceObjectKey === "string" &&
    (v.model === "2stems" || v.model === "4stems" || v.model === "5stems")
  );
}

async function markJobRunning(pool: Pool, jobId: string): Promise<void> {
  await pool.query(
    `
      UPDATE jobs
      SET status = 'running',
          attempts = COALESCE(attempts, 0) + 1,
          started_at = COALESCE(started_at, NOW()),
          finished_at = NULL,
          error_code = NULL,
          error_message = NULL,
          updated_at = NOW()
      WHERE id = $1 AND status IN ('queued', 'failed')
    `,
    [jobId],
  );
}

async function markJobFailed(
  pool: Pool,
  params: { jobId: string; projectId?: string; errorCode: string; errorMessage: string },
): Promise<void> {
  const errorMessage = params.errorMessage.slice(0, 2000);
  const result = await pool.query(
    `
      UPDATE jobs
      SET status = 'failed',
          error_code = $2,
          error_message = $3,
          finished_at = NOW(),
          updated_at = NOW()
      WHERE id = $1 AND status IN ('queued', 'running')
      RETURNING project_id
    `,
    [params.jobId, params.errorCode.slice(0, 100), errorMessage],
  );
  const projectId = params.projectId ?? (result.rows[0]?.project_id as string | undefined);
  if (projectId) {
    await pool.query(
      `UPDATE projects SET status = 'failed', updated_at = NOW() WHERE id = $1 AND status <> 'ready'`,
      [projectId],
    );
  }
}

function runPythonProcessor(payload: SeparationPayload): Promise<void> {
  return new Promise((resolve, reject) => {
    const pythonBin = process.env.PYTHON_BIN?.trim() || "python";
    const args = ["-m", "src.process_job", "--payload", JSON.stringify(payload)];
    const child = spawn(pythonBin, args, {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.length > 20000) stdout = stdout.slice(-20000);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to start Python processor: ${err.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        if (stdout.trim()) {
          log("python_processor_stdout", { jobId: payload.jobId, output: stdout.trim().slice(-4000) });
        }
        resolve();
        return;
      }
      const detail = (stderr || stdout || `Python processor exited with code ${code ?? "unknown"}`).trim();
      reject(new Error(detail.slice(-4000)));
    });
  });
}

async function processSeparationJob(pool: Pool, job: Job): Promise<void> {
  if (job.name !== JOB_NAME) {
    throw new Error(`Unsupported job name: ${job.name}`);
  }
  if (!isPayload(job.data)) {
    throw new Error("Invalid separation job payload");
  }
  const payload = job.data;

  log("job_received", { queue: QUEUE_NAME, jobName: job.name, bullmqJobId: job.id, jobId: payload.jobId });
  await markJobRunning(pool, payload.jobId);

  try {
    await runPythonProcessor(payload);
    log("job_succeeded", { jobId: payload.jobId, projectId: payload.projectId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markJobFailed(pool, {
      jobId: payload.jobId,
      projectId: payload.projectId,
      errorCode: "processor_failed",
      errorMessage: message,
    });
    log("job_failed", { jobId: payload.jobId, projectId: payload.projectId, error: message.slice(0, 1000) });
    throw error;
  }
}

async function main(): Promise<void> {
  const redisUrl = requireEnv("REDIS_URL");
  const databaseUrl = requireEnv("DATABASE_URL");
  const concurrency = parseConcurrency(process.env.WORKER_CONCURRENCY);

  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const pool = new Pool({ connectionString: databaseUrl, max: Math.max(2, concurrency) });

  const worker = new Worker(QUEUE_NAME, async (job) => processSeparationJob(pool, job), {
    connection,
    concurrency,
  });

  worker.on("ready", () => {
    log("worker_ready", { queue: QUEUE_NAME, concurrency });
  });
  worker.on("error", (err) => {
    log("worker_error", { error: err.message });
  });
  worker.on("failed", (job, err) => {
    log("bullmq_job_failed", { bullmqJobId: job?.id, name: job?.name, error: err.message });
  });

  const shutdown = async (signal: string) => {
    log("worker_shutdown", { signal });
    await worker.close();
    await pool.end();
    connection.disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  log("worker_started", { queue: QUEUE_NAME, concurrency });
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  log("worker_fatal", { error: message });
  process.exit(1);
});
