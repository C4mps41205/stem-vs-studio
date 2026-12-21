import { randomUUID } from "node:crypto";
import { pool } from "../../db/pool.js";
import { fail, HttpError } from "../../lib/http.js";
import { enqueueAudioJob, type AudioJobPayload } from "../../lib/queue.js";
import type { SeparationModel } from "../../lib/separation-models.js";
import { getProject, getSourceObjectKey } from "../projects/projects.service.js";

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
    updatedAt: row.updated_at,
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

async function createProjectJob(params: {
  userId: string;
  projectId: string;
  type: "separate" | "analyze_tempo" | "render_export";
  timelineVersionId?: string | null;
  idempotencyKey: string;
  inputJson: Record<string, unknown>;
  payload: (jobId: string) => AudioJobPayload;
}) {
  const {
    userId,
    projectId,
    type,
    timelineVersionId = null,
    idempotencyKey,
    inputJson,
    payload,
  } = params;
  await getProject(userId, projectId);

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

  if (existing.rows[0]) {
    if (existing.rows[0].status === "succeeded") return mapJob(existing.rows[0]);
    if (existing.rows[0].status === "queued" || existing.rows[0].status === "running") {
      fail(409, "active_job_exists", "User already has a queued or running job.");
    }
    jobId = existing.rows[0].id;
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
        `INSERT INTO jobs (id,user_id,project_id,timeline_version_id,type,status,idempotency_key,input_json)
       VALUES ($1,$2,$3,$4,$5,'queued',$6,$7::jsonb)`,
        [
          jobId,
          userId,
          projectId,
          timelineVersionId,
          type,
          idempotencyKey,
          JSON.stringify(inputJson),
        ]
      );
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        fail(409, "active_job_exists", "User already has a queued or running job.");
      }
      throw err;
    }
  }

  try {
    await enqueueAudioJob(type, payload(jobId));
  } catch (err) {
    await pool.query(
      `UPDATE jobs
       SET status='failed', error_code='queue_unavailable', error_message=$2, finished_at=NOW(), updated_at=NOW()
       WHERE id=$1`,
      [jobId, err instanceof Error ? err.message : "Unable to enqueue job."]
    );
    fail(503, "queue_unavailable", "Unable to enqueue job.");
  }

  const job = await findJob(userId, jobId);
  if (!job) throw new HttpError(500, "internal_error", "Job could not be read after enqueue.");
  return mapJob(job);
}

export async function createSeparationJob(
  userId: string,
  projectId: string,
  model: SeparationModel
) {
  const sourceObjectKey = await getSourceObjectKey(userId, projectId);
  return createProjectJob({
    userId,
    projectId,
    type: "separate",
    idempotencyKey: `separate:${projectId}:${model}`,
    inputJson: { model, sourceObjectKey },
    payload: (jobId) => ({ jobId, projectId, userId, sourceObjectKey, model }),
  });
}

export async function createTempoAnalysisJob(userId: string, projectId: string) {
  const sourceObjectKey = await getSourceObjectKey(userId, projectId);
  return createProjectJob({
    userId,
    projectId,
    type: "analyze_tempo",
    idempotencyKey: `analyze:${projectId}:${sourceObjectKey}`,
    inputJson: { sourceObjectKey },
    payload: (jobId) => ({ jobId, projectId, userId, sourceObjectKey }),
  });
}

export async function createRenderExportJob(userId: string, projectId: string) {
  await getProject(userId, projectId);
  const timeline = await pool.query<{ id: string }>(
    `SELECT tv.id
     FROM projects p
     JOIN timeline_versions tv ON tv.id = p.current_timeline_version_id AND tv.project_id = p.id
     WHERE p.id=$1 AND p.user_id=$2 AND p.deleted_at IS NULL
     LIMIT 1`,
    [projectId, userId]
  );
  const timelineVersionId = timeline.rows[0]?.id;
  if (!timelineVersionId) {
    fail(409, "timeline_not_found", "A timeline version is required before export.");
  }

  const stems = await pool.query<{ id: string }>(
    `SELECT t.id
     FROM tracks t
     JOIN file_objects fo ON fo.id = t.source_file_id AND fo.owner_user_id = $2
     WHERE t.project_id=$1 AND t.type='stem' AND fo.upload_status='uploaded' AND fo.deleted_at IS NULL
     LIMIT 1`,
    [projectId, userId]
  );
  if (!stems.rows[0]) {
    fail(409, "stems_not_ready", "At least one separated stem is required before export.");
  }

  return createProjectJob({
    userId,
    projectId,
    type: "render_export",
    timelineVersionId,
    idempotencyKey: `export:${projectId}:${timelineVersionId}`,
    inputJson: { timelineVersionId },
    payload: (jobId) => ({ jobId, projectId, userId, timelineVersionId }),
  });
}
