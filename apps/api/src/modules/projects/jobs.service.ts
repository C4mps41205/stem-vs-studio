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
  type: "separate" | "analyze_tempo" | "render_export" | "analyze_chords" | "transcribe_lyrics";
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

export async function createChordAnalysisJob(
  userId: string,
  projectId: string,
  fileObjectId: string
) {
  const result = await pool.query<{
    object_key: string;
    is_source: boolean;
    track_type: string | null;
    stem_kind: string | null;
    track_name: string | null;
  }>(
    `SELECT fo.object_key,
            (p.source_file_id = fo.id) AS is_source,
            t.type AS track_type,
            t.stem_kind,
            t.name AS track_name
     FROM file_objects fo
     JOIN projects p ON p.id=$2 AND p.user_id=$1 AND p.deleted_at IS NULL
     LEFT JOIN tracks t ON t.project_id=p.id AND t.source_file_id=fo.id
     WHERE fo.id=$3 AND fo.owner_user_id=$1 AND fo.deleted_at IS NULL
       AND fo.upload_status='uploaded'
       AND (p.source_file_id=fo.id OR t.id IS NOT NULL)
     ORDER BY (p.source_file_id=fo.id) DESC, t.id
     LIMIT 1`,
    [userId, projectId, fileObjectId]
  );
  const row = result.rows[0];
  if (!row) fail(404, "file_not_found", "Audio file not found in this project.");

  let stemKind: string | null = null;
  let trackName = "Original mix";
  if (!row.is_source) {
    if (row.track_type === "recorded") {
      trackName = row.track_name ?? "Recorded take";
    } else {
      stemKind = row.stem_kind;
      if (!stemKind || !["guitar", "piano", "other"].includes(stemKind)) {
        fail(400, "chord_analysis_not_supported", "Chords are not available for this track.");
      }
      trackName = row.track_name ?? stemKind;
    }
  }

  return createProjectJob({
    userId,
    projectId,
    type: "analyze_chords",
    idempotencyKey: `chords:${projectId}:${fileObjectId}:lv-chordia-onnx-v1`,
    inputJson: {
      fileObjectId,
      sourceObjectKey: row.object_key,
      stemKind,
      trackName,
    },
    payload: (jobId) => ({
      jobId,
      projectId,
      userId,
      sourceObjectKey: row.object_key,
      fileObjectId,
      stemKind,
      trackName,
    }),
  });
}

export async function createLyricsAnalysisJob(userId: string, projectId: string) {
  const sourceResult = await pool.query<{
    source_file_id: string;
    object_key: string;
  }>(
    `SELECT p.source_file_id, fo.object_key
     FROM projects p
     JOIN file_objects fo ON fo.id=p.source_file_id AND fo.owner_user_id=$1
     WHERE p.id=$2 AND p.user_id=$1 AND p.deleted_at IS NULL
       AND fo.upload_status='uploaded' AND fo.deleted_at IS NULL
     LIMIT 1`,
    [userId, projectId]
  );
  const source = sourceResult.rows[0];
  if (!source) {
    fail(409, "source_not_ready", "An uploaded source audio file is required.");
  }

  const vocalsResult = await pool.query<{
    file_object_id: string;
    object_key: string;
  }>(
    `SELECT fo.id AS file_object_id, fo.object_key
     FROM tracks t
     JOIN file_objects fo ON fo.id=t.source_file_id AND fo.owner_user_id=$2
     WHERE t.project_id=$1 AND t.stem_kind='vocals'
       AND fo.upload_status='uploaded' AND fo.deleted_at IS NULL
     ORDER BY t.updated_at DESC
     LIMIT 1`,
    [projectId, userId]
  );
  const vocals = vocalsResult.rows[0];
  if (!vocals) {
    fail(
      409,
      "vocals_stem_required",
      "Separate the project with a model that produces vocals before transcribing lyrics."
    );
  }

  // The vocals stem keeps the identity of the separation model that produced it.
  const separationResult = await pool.query<{ model: string | null }>(
    `SELECT j.input_json->>'model' AS model
     FROM jobs j
     WHERE j.project_id=$1 AND j.user_id=$2 AND j.type='separate' AND j.status='succeeded'
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(j.output_json->'stems') AS stem
         WHERE stem->>'fileObjectId'=$3
       )
     ORDER BY j.created_at DESC
     LIMIT 1`,
    [projectId, userId, vocals.file_object_id]
  );
  const separationModel = separationResult.rows[0]?.model ?? null;

  return createProjectJob({
    userId,
    projectId,
    type: "transcribe_lyrics",
    idempotencyKey: `lyrics:${projectId}:${source.source_file_id}:${vocals.file_object_id}:${separationModel ?? "unknown"}:faster-whisper-v1`,
    inputJson: {
      sourceObjectKey: source.object_key,
      vocalsObjectKey: vocals.object_key,
      vocalsFileId: vocals.file_object_id,
      separationModel,
      sourceFileId: source.source_file_id,
    },
    payload: (jobId) => ({
      jobId,
      projectId,
      userId,
      sourceObjectKey: source.object_key,
      vocalsObjectKey: vocals.object_key,
      vocalsFileId: vocals.file_object_id,
      separationModel,
      sourceFileId: source.source_file_id,
    }),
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
