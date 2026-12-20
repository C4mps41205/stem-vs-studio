import { Pool, type PoolClient } from "pg";
import { UnrecoverableError } from "bullmq";
import type {
  ProcessedStem,
  ProcessedWaveform,
  ProcessorOutput,
  SeparationPayload,
  TempoAnalysisOutput,
  TempoAnalysisPayload,
} from "./processor-client.js";

export type QueueRecoveryRow = {
  id: string;
  project_id: string;
  user_id: string;
  status: string;
  type: string;
  source_object_key: string | null;
  upload_status: string | null;
  model: string | null;
};

const stemOrder: Record<ProcessedStem["stemKind"], number> = {
  vocals: 0,
  drums: 1,
  bass: 2,
  piano: 3,
  other: 4,
};

async function rollback(client: PoolClient): Promise<void> {
  await client.query("ROLLBACK");
}

export async function getQueueRecoveryRows(
  pool: Pool,
  staleRunningSeconds: number
): Promise<QueueRecoveryRow[]> {
  const result = await pool.query<QueueRecoveryRow>(
    `SELECT j.id,j.project_id,j.user_id,j.status,j.type,
            f.object_key AS source_object_key,f.upload_status,j.input_json->>'model' AS model
     FROM jobs j
     LEFT JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
     LEFT JOIN file_objects f ON f.id=p.source_file_id AND f.owner_user_id=j.user_id
     WHERE j.type IN ('separate','analyze_tempo') AND (
       j.status='queued' OR
       (j.status='running' AND j.updated_at < NOW() - ($1 * INTERVAL '1 second'))
     )
     ORDER BY j.created_at`,
    [staleRunningSeconds]
  );
  return result.rows;
}

export async function markJobRunning(pool: Pool, payload: SeparationPayload): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<{
      status: string;
      project_id: string;
      user_id: string;
      type: string;
      source_object_key: string | null;
      upload_status: string | null;
      model: string | null;
    }>(
      `SELECT j.status,j.project_id,j.user_id,j.type,
              f.object_key AS source_object_key,f.upload_status,j.input_json->>'model' AS model
       FROM jobs j
       JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
       JOIN file_objects f ON f.id=p.source_file_id AND f.owner_user_id=j.user_id
       WHERE j.id=$1
       FOR UPDATE OF j,p`,
      [payload.jobId]
    );
    const row = result.rows[0];
    if (!row) {
      throw new UnrecoverableError("Job, project, or uploaded source file was not found");
    }
    if (
      row.project_id !== payload.projectId ||
      row.user_id !== payload.userId ||
      row.type !== "separate" ||
      row.source_object_key !== payload.sourceObjectKey ||
      row.upload_status !== "uploaded" ||
      row.model !== payload.model
    ) {
      throw new UnrecoverableError("Job payload does not match its project and uploaded source");
    }
    if (row.status === "succeeded") {
      await client.query("COMMIT");
      return false;
    }
    if (!["queued", "running"].includes(row.status)) {
      throw new UnrecoverableError(`Job cannot be processed from status '${row.status}'`);
    }

    await client.query(
      `UPDATE jobs
       SET status='running', attempts=attempts+1, started_at=COALESCE(started_at,NOW()),
           finished_at=NULL, error_code=NULL, error_message=NULL, updated_at=NOW()
       WHERE id=$1`,
      [payload.jobId]
    );
    await client.query(
      `UPDATE projects SET status='processing', updated_at=NOW()
       WHERE id=$1 AND user_id=$2`,
      [payload.projectId, payload.userId]
    );
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}

export async function markTempoJobRunning(
  pool: Pool,
  payload: TempoAnalysisPayload
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<{
      status: string;
      project_id: string;
      user_id: string;
      type: string;
      source_object_key: string | null;
      upload_status: string | null;
    }>(
      `SELECT j.status,j.project_id,j.user_id,j.type,
              f.object_key AS source_object_key,f.upload_status
       FROM jobs j
       JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
       JOIN file_objects f ON f.id=p.source_file_id AND f.owner_user_id=j.user_id
       WHERE j.id=$1
       FOR UPDATE OF j,p`,
      [payload.jobId]
    );
    const row = result.rows[0];
    if (!row) {
      throw new UnrecoverableError("Job, project, or uploaded source file was not found");
    }
    if (
      row.project_id !== payload.projectId ||
      row.user_id !== payload.userId ||
      row.type !== "analyze_tempo" ||
      row.source_object_key !== payload.sourceObjectKey ||
      row.upload_status !== "uploaded"
    ) {
      throw new UnrecoverableError("Job payload does not match its project and uploaded source");
    }
    if (row.status === "succeeded") {
      await client.query("COMMIT");
      return false;
    }
    if (!["queued", "running"].includes(row.status)) {
      throw new UnrecoverableError(`Job cannot be processed from status '${row.status}'`);
    }

    await client.query(
      `UPDATE jobs
       SET status='running', attempts=attempts+1, started_at=COALESCE(started_at,NOW()),
           finished_at=NULL, error_code=NULL, error_message=NULL, updated_at=NOW()
       WHERE id=$1`,
      [payload.jobId]
    );
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}

async function upsertStem(
  client: PoolClient,
  payload: SeparationPayload,
  stem: ProcessedStem
): Promise<string> {
  const fileResult = await client.query<{ id: string }>(
    `INSERT INTO file_objects
       (owner_user_id,bucket,object_key,purpose,mime_type,size_bytes,upload_status)
     VALUES ($1,$2,$3,'stem','audio/wav',$4,'uploaded')
     ON CONFLICT (bucket,object_key) DO UPDATE SET
       purpose=EXCLUDED.purpose,mime_type=EXCLUDED.mime_type,size_bytes=EXCLUDED.size_bytes,
       upload_status='uploaded',deleted_at=NULL,updated_at=NOW()
     WHERE file_objects.owner_user_id=EXCLUDED.owner_user_id
     RETURNING id`,
    [payload.userId, stem.bucket, stem.objectKey, stem.sizeBytes]
  );
  const fileId = fileResult.rows[0]?.id;
  if (!fileId) {
    throw new Error(`Stem object key is already owned by another user: ${stem.objectKey}`);
  }

  const trackResult = await client.query<{ id: string }>(
    `SELECT id FROM tracks
     WHERE project_id=$1 AND type='stem' AND stem_kind=$2
     ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
    [payload.projectId, stem.stemKind]
  );
  const trackId = trackResult.rows[0]?.id;
  if (trackId) {
    await client.query(
      `UPDATE tracks SET name=$1,display_order=$2,source_file_id=$3,updated_at=NOW()
       WHERE id=$4`,
      [stem.name, stemOrder[stem.stemKind], fileId, trackId]
    );
  } else {
    await client.query(
      `INSERT INTO tracks
         (project_id,type,stem_kind,name,display_order,volume_db,pan,is_muted,is_solo,source_file_id)
       VALUES ($1,'stem',$2,$3,$4,0,0,FALSE,FALSE,$5)`,
      [payload.projectId, stem.stemKind, stem.name, stemOrder[stem.stemKind], fileId]
    );
  }
  return fileId;
}

async function upsertWaveform(
  client: PoolClient,
  payload: SeparationPayload,
  waveform: ProcessedWaveform
): Promise<string> {
  const audioResult = await client.query(
    `UPDATE file_objects
     SET duration_ms=$4,updated_at=NOW()
     WHERE owner_user_id=$1 AND object_key=$2 AND bucket=$3 AND purpose IN ('source_audio','stem')
       AND upload_status='uploaded' AND deleted_at IS NULL`,
    [payload.userId, waveform.audioObjectKey, waveform.bucket, waveform.durationMs]
  );
  if (audioResult.rowCount !== 1) {
    throw new Error(`Audio object for waveform was not found or is not owned by the job user`);
  }

  const fileResult = await client.query<{ id: string }>(
    `INSERT INTO file_objects
       (owner_user_id,bucket,object_key,purpose,mime_type,size_bytes,duration_ms,sample_rate,channels,upload_status)
     VALUES ($1,$2,$3,'waveform_peaks',$4,$5,$6,1000,1,'uploaded')
     ON CONFLICT (bucket,object_key) DO UPDATE SET
       purpose=EXCLUDED.purpose,mime_type=EXCLUDED.mime_type,size_bytes=EXCLUDED.size_bytes,
       duration_ms=EXCLUDED.duration_ms,sample_rate=EXCLUDED.sample_rate,channels=EXCLUDED.channels,
       upload_status='uploaded',deleted_at=NULL,updated_at=NOW()
     WHERE file_objects.owner_user_id=EXCLUDED.owner_user_id
     RETURNING id`,
    [
      payload.userId,
      waveform.bucket,
      waveform.objectKey,
      waveform.mimeType,
      waveform.sizeBytes,
      waveform.durationMs,
    ]
  );
  const fileId = fileResult.rows[0]?.id;
  if (!fileId) {
    throw new Error(`Waveform object key is already owned by another user: ${waveform.objectKey}`);
  }
  return fileId;
}

export async function markJobSucceeded(
  pool: Pool,
  payload: SeparationPayload,
  output: ProcessorOutput
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{ id: string }>(
      `SELECT id FROM jobs
       WHERE id=$1 AND project_id=$2 AND user_id=$3 AND type='separate' AND status='running'
       FOR UPDATE`,
      [payload.jobId, payload.projectId, payload.userId]
    );
    if (!jobResult.rows[0]) {
      throw new Error("Job is no longer running; refusing to persist processor output");
    }

    const stems = [];
    for (const stem of output.stems) {
      const fileObjectId = await upsertStem(client, payload, stem);
      stems.push({ ...stem, fileObjectId });
    }
    const waveforms = [];
    for (const waveform of output.waveforms) {
      const fileObjectId = await upsertWaveform(client, payload, waveform);
      waveforms.push({ ...waveform, fileObjectId });
    }
    const outputJson = {
      model: output.model,
      sourceObjectKey: output.sourceObjectKey,
      stems,
      waveforms,
    };

    const updatedJob = await client.query(
      `UPDATE jobs
       SET status='succeeded',output_json=$2::jsonb,error_code=NULL,error_message=NULL,
           finished_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND status='running'`,
      [payload.jobId, JSON.stringify(outputJson)]
    );
    const updatedProject = await client.query(
      `UPDATE projects SET status='ready',updated_at=NOW()
       WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`,
      [payload.projectId, payload.userId]
    );
    if (updatedJob.rowCount !== 1 || updatedProject.rowCount !== 1) {
      throw new Error("Could not finalize the separation job and project");
    }
    await client.query("COMMIT");
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}

export async function markTempoJobSucceeded(
  pool: Pool,
  payload: TempoAnalysisPayload,
  output: TempoAnalysisOutput
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{ id: string }>(
      `SELECT id FROM jobs
       WHERE id=$1 AND project_id=$2 AND user_id=$3 AND type='analyze_tempo' AND status='running'
       FOR UPDATE`,
      [payload.jobId, payload.projectId, payload.userId]
    );
    if (!jobResult.rows[0]) {
      throw new Error("Job is no longer running; refusing to persist tempo analysis");
    }
    // Serialize with manual timeline edits, which lock the project row too.
    const projectLock = await client.query<{ id: string }>(
      `SELECT id FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR UPDATE`,
      [payload.projectId, payload.userId]
    );
    if (!projectLock.rows[0]) {
      throw new Error("Project is no longer available for this job");
    }

    const next = await client.query<{ version_number: number }>(
      `SELECT COALESCE(MAX(version_number),0)+1 AS version_number
       FROM timeline_versions WHERE project_id=$1`,
      [payload.projectId]
    );
    const bpmMode = output.tempoMap.length > 1 ? "auto_map" : "fixed";
    const versionResult = await client.query<{ id: string }>(
      `INSERT INTO timeline_versions
         (project_id,version_number,source,bpm_mode,bpm,beat_offset_ms,time_signature_num,
          time_signature_den,tempo_map_json,click_settings_json,created_by_user_id)
       VALUES ($1,$2,'auto',$3,$4,$5,$6,$7,$8::jsonb,'{}'::jsonb,$9)
       RETURNING id`,
      [
        payload.projectId,
        next.rows[0]!.version_number,
        bpmMode,
        output.bpm,
        output.beatOffsetMs,
        output.timeSignatureNum,
        output.timeSignatureDen,
        JSON.stringify(output.tempoMap),
        payload.userId,
      ]
    );
    const timelineVersionId = versionResult.rows[0]!.id;

    const updatedJob = await client.query(
      `UPDATE jobs
       SET status='succeeded',timeline_version_id=$3,output_json=$2::jsonb,
           error_code=NULL,error_message=NULL,finished_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND status='running'`,
      [payload.jobId, JSON.stringify({ timelineVersionId, ...output }), timelineVersionId]
    );
    const updatedProject = await client.query(
      `UPDATE projects SET current_timeline_version_id=$1,updated_at=NOW()
       WHERE id=$2 AND user_id=$3 AND deleted_at IS NULL`,
      [timelineVersionId, payload.projectId, payload.userId]
    );
    if (updatedJob.rowCount !== 1 || updatedProject.rowCount !== 1) {
      throw new Error("Could not finalize the tempo analysis job and timeline version");
    }
    await client.query("COMMIT");
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}

export async function markJobFailed(
  pool: Pool,
  payload: { jobId: string; projectId?: string },
  errorCode: string,
  errorMessage: string,
  options: { touchProject?: boolean } = {}
): Promise<void> {
  const touchProject = options.touchProject ?? true;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<{ project_id: string }>(
      `UPDATE jobs
       SET status='failed',error_code=$2,error_message=$3,finished_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND status IN ('queued','running')
       RETURNING project_id`,
      [payload.jobId, errorCode.slice(0, 100), errorMessage.slice(0, 2000)]
    );
    const projectId = result.rows[0]?.project_id ?? payload.projectId;
    if (projectId && touchProject) {
      await client.query(
        `UPDATE projects SET status='failed',updated_at=NOW()
         WHERE id=$1 AND status<>'ready'`,
        [projectId]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
