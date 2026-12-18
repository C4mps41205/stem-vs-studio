import { randomUUID } from "node:crypto";
import { pool } from "../../db/pool.js";
import { fail, HttpError } from "../../lib/http.js";
import { enqueueSeparation, enqueueTranscription } from "../../lib/queue.js";
import {
  getProject,
  getSourceObjectKey,
  getVocalsObjectKey
} from "../projects/projects.service.js";

type JobRow = {
  id: string;
  user_id: string;
  project_id: string;
  timeline_version_id: string | null;
  type: string;
  status: string;
  idempotency_key: string;
  input_json: unknown;
  output_json: unknown;
  error_code: string | null;
  error_message: string | null;
  attempts: number;
  started_at: Date | null;
  finished_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

type SeparationModel = "2stems" | "4stems" | "5stems";

function mapJob(row: JobRow) {
  return {
    id: row.id,
    userId: row.user_id,
    projectId: row.project_id,
    timelineVersionId: row.timeline_version_id,
    type: row.type,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    input: row.input_json,
    output: row.output_json,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    attempts: row.attempts,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function findJob(userId: string, jobId: string): Promise<JobRow | null> {
  const result = await pool.query<JobRow>(
    `SELECT id,user_id,project_id,timeline_version_id,type,status,idempotency_key,
            input_json,output_json,error_code,error_message,attempts,started_at,
            finished_at,created_at,updated_at
     FROM jobs
     WHERE id=$1 AND user_id=$2
     LIMIT 1`,
    [jobId, userId]
  );
  return result.rows[0] ?? null;
}

export async function getJob(userId: string, jobId: string) {
  const job = await findJob(userId, jobId);
  if (!job) fail(404, "job_not_found", "Job not found.");
  return mapJob(job);
}

export async function getProjectJobs(userId: string, projectId: string) {
  await getProject(userId, projectId);
  const result = await pool.query<JobRow>(
    `SELECT id,user_id,project_id,timeline_version_id,type,status,idempotency_key,
            input_json,output_json,error_code,error_message,attempts,started_at,
            finished_at,created_at,updated_at
     FROM jobs
     WHERE user_id=$1 AND project_id=$2
     ORDER BY created_at DESC`,
    [userId, projectId]
  );
  return result.rows.map(mapJob);
}

type QueueableJobType = "separate" | "transcribe_lyrics";

async function nextAttemptIdempotencyKey(
  userId: string,
  type: QueueableJobType,
  baseKey: string
): Promise<string> {
  const result = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM jobs
     WHERE user_id=$1 AND type=$2 AND (idempotency_key=$3 OR idempotency_key LIKE $3 || ':%')`,
    [userId, type, baseKey]
  );
  return `${baseKey}:${(result.rows[0]?.count ?? 0) + 1}`;
}

async function createQueuedJob(params: {
  userId: string;
  projectId: string;
  type: QueueableJobType;
  idempotencyKey: string;
  inputJson: Record<string, unknown>;
  enqueue: (jobId: string) => Promise<string>;
  enqueueErrorMessage: string;
  // When true, a terminal (succeeded/failed) job with the same idempotency key
  // does not short-circuit the request: a new attempt is created under a
  // versioned key. Queued/running jobs still return 409.
  allowNewAttemptAfterTerminal?: boolean;
}) {
  const {
    userId,
    projectId,
    type,
    idempotencyKey,
    inputJson,
    enqueue,
    enqueueErrorMessage,
    allowNewAttemptAfterTerminal = false
  } = params;

  const active = await pool.query<{ id: string }>(
    `SELECT id FROM jobs WHERE user_id=$1 AND status IN ('queued','running') LIMIT 1`,
    [userId]
  );
  if (active.rows[0]) fail(409, "active_job_exists", "User already has a queued or running job.");

  const existing = await pool.query<JobRow>(
    `SELECT id,user_id,project_id,timeline_version_id,type,status,idempotency_key,
            input_json,output_json,error_code,error_message,attempts,started_at,
            finished_at,created_at,updated_at
     FROM jobs
     WHERE user_id=$1 AND type=$2 AND idempotency_key=$3
     LIMIT 1`,
    [userId, type, idempotencyKey]
  );
  let jobId: string;
  let jobIdempotencyKey = idempotencyKey;
  let jobToReuse: JobRow | null = null;
  const existingJob = existing.rows[0];

  if (existingJob) {
    if (existingJob.status === "queued" || existingJob.status === "running") {
      fail(409, "active_job_exists", "User already has a queued or running job.");
    }
    const isTerminal = existingJob.status === "succeeded" || existingJob.status === "failed";
    if (isTerminal && allowNewAttemptAfterTerminal) {
      jobIdempotencyKey = await nextAttemptIdempotencyKey(userId, type, idempotencyKey);
    } else if (existingJob.status === "succeeded") {
      return mapJob(existingJob);
    } else {
      jobToReuse = existingJob;
    }
  }

  if (jobToReuse) {
    jobId = jobToReuse.id;
    await pool.query(
      `UPDATE jobs
       SET status='queued', input_json=$2::jsonb, error_code=NULL, error_message=NULL,
           attempts=0, started_at=NULL, finished_at=NULL, updated_at=NOW()
       WHERE id=$1`,
      [jobId, JSON.stringify(inputJson)]
    );
  } else {
    jobId = randomUUID();
    try {
      await pool.query(
        `INSERT INTO jobs (id,user_id,project_id,type,status,idempotency_key,input_json)
         VALUES ($1,$2,$3,$4,'queued',$5,$6::jsonb)`,
        [jobId, userId, projectId, type, jobIdempotencyKey, JSON.stringify(inputJson)]
      );
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        fail(409, "active_job_exists", "User already has a queued or running job.");
      }
      throw err;
    }
  }

  try {
    await enqueue(jobId);
  } catch (err) {
    await pool.query(
      `UPDATE jobs
       SET status='failed', error_code='queue_unavailable', error_message=$2, finished_at=NOW(), updated_at=NOW()
       WHERE id=$1`,
      [jobId, err instanceof Error ? err.message : enqueueErrorMessage]
    );
    fail(503, "queue_unavailable", enqueueErrorMessage);
  }

  const job = await findJob(userId, jobId);
  if (!job) throw new HttpError(500, "internal_error", "Job could not be read after enqueue.");
  return mapJob(job);
}

export async function createSeparationJob(userId: string, projectId: string, model: SeparationModel) {
  await getProject(userId, projectId);
  const sourceObjectKey = await getSourceObjectKey(userId, projectId);

  return createQueuedJob({
    userId,
    projectId,
    type: "separate",
    idempotencyKey: `separate:${projectId}:${model}`,
    inputJson: { model, sourceObjectKey },
    enqueue: (jobId) => enqueueSeparation({ jobId, projectId, userId, sourceObjectKey, model }),
    enqueueErrorMessage: "Unable to enqueue separation job."
  });
}

export async function createTranscriptionJob(userId: string, projectId: string) {
  const sourceObjectKey = await getSourceObjectKey(userId, projectId);
  const vocalsObjectKey = await getVocalsObjectKey(userId, projectId);

  return createQueuedJob({
    userId,
    projectId,
    type: "transcribe_lyrics",
    idempotencyKey: `transcribe_lyrics:${projectId}`,
    inputJson: { sourceObjectKey, vocalsObjectKey },
    enqueue: (jobId) =>
      enqueueTranscription({ jobId, projectId, userId, sourceObjectKey, vocalsObjectKey }),
    enqueueErrorMessage: "Unable to enqueue lyrics transcription job.",
    allowNewAttemptAfterTerminal: true
  });
}
