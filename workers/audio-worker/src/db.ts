import { Pool, type PoolClient } from "pg";
import { UnrecoverableError } from "bullmq";
import type {
  ProcessedStem,
  ProcessedWaveform,
  ProcessorOutput,
  SeparationPayload,
  TranscriptionOutput,
  TranscriptionPayload,
} from "./processor-client.js";

export type QueueRecoveryRow = {
  id: string;
  project_id: string;
  user_id: string;
  type: string;
  status: string;
  source_object_key: string | null;
  upload_status: string | null;
  model: string | null;
  vocals_object_key: string | null;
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

export async function getQueueRecoveryRows(pool: Pool, staleRunningSeconds: number): Promise<QueueRecoveryRow[]> {
  const result = await pool.query<QueueRecoveryRow>(
    `SELECT j.id,j.project_id,j.user_id,j.type,j.status,
            f.object_key AS source_object_key,f.upload_status,
            j.input_json->>'model' AS model,
            j.input_json->>'vocalsObjectKey' AS vocals_object_key
     FROM jobs j
     LEFT JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
     LEFT JOIN file_objects f ON f.id=p.source_file_id AND f.owner_user_id=j.user_id
     WHERE j.type IN ('separate','transcribe_lyrics') AND (
       j.status='queued' OR
       (j.status='running' AND j.updated_at < NOW() - ($1 * INTERVAL '1 second'))
     )
     ORDER BY j.created_at`,
    [staleRunningSeconds],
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
      [payload.jobId],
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
      [payload.jobId],
    );
    await client.query(
      `UPDATE projects SET status='processing', updated_at=NOW()
       WHERE id=$1 AND user_id=$2`,
      [payload.projectId, payload.userId],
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

export async function markTranscriptionJobRunning(
  pool: Pool,
  payload: TranscriptionPayload,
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
      vocals_object_key: string | null;
    }>(
      `SELECT j.status,j.project_id,j.user_id,j.type,
              f.object_key AS source_object_key,f.upload_status,
              (SELECT vf.object_key
               FROM tracks t
               JOIN file_objects vf ON vf.id=t.source_file_id
               WHERE t.project_id=j.project_id AND t.type='stem' AND t.stem_kind='vocals'
                 AND vf.owner_user_id=j.user_id AND vf.upload_status='uploaded' AND vf.deleted_at IS NULL
               ORDER BY t.created_at DESC
               LIMIT 1) AS vocals_object_key
       FROM jobs j
       JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
       JOIN file_objects f ON f.id=p.source_file_id AND f.owner_user_id=j.user_id
       WHERE j.id=$1
       FOR UPDATE OF j,p`,
      [payload.jobId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new UnrecoverableError("Job, project, or uploaded source file was not found");
    }
    const expectedVocalsObjectKey = row.vocals_object_key ?? null;
    if (
      row.project_id !== payload.projectId ||
      row.user_id !== payload.userId ||
      row.type !== "transcribe_lyrics" ||
      row.source_object_key !== payload.sourceObjectKey ||
      row.upload_status !== "uploaded" ||
      expectedVocalsObjectKey !== payload.vocalsObjectKey
    ) {
      throw new UnrecoverableError("Job payload does not match its project, uploaded source, or vocals stem");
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
      [payload.jobId],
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
  stem: ProcessedStem,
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
    [payload.userId, stem.bucket, stem.objectKey, stem.sizeBytes],
  );
  const fileId = fileResult.rows[0]?.id;
  if (!fileId) {
    throw new Error(`Stem object key is already owned by another user: ${stem.objectKey}`);
  }

  const trackResult = await client.query<{ id: string }>(
    `SELECT id FROM tracks
     WHERE project_id=$1 AND type='stem' AND stem_kind=$2
     ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
    [payload.projectId, stem.stemKind],
  );
  const trackId = trackResult.rows[0]?.id;
  if (trackId) {
    await client.query(
      `UPDATE tracks SET name=$1,display_order=$2,source_file_id=$3,updated_at=NOW()
       WHERE id=$4`,
      [stem.name, stemOrder[stem.stemKind], fileId, trackId],
    );
  } else {
    await client.query(
      `INSERT INTO tracks
         (project_id,type,stem_kind,name,display_order,volume_db,pan,is_muted,is_solo,source_file_id)
       VALUES ($1,'stem',$2,$3,$4,0,0,FALSE,FALSE,$5)`,
      [payload.projectId, stem.stemKind, stem.name, stemOrder[stem.stemKind], fileId],
    );
  }
  return fileId;
}

async function upsertWaveform(
  client: PoolClient,
  payload: SeparationPayload,
  waveform: ProcessedWaveform,
): Promise<string> {
  const audioResult = await client.query(
    `UPDATE file_objects
     SET duration_ms=$4,updated_at=NOW()
     WHERE owner_user_id=$1 AND object_key=$2 AND bucket=$3 AND purpose IN ('source_audio','stem')
       AND upload_status='uploaded' AND deleted_at IS NULL`,
    [payload.userId, waveform.audioObjectKey, waveform.bucket, waveform.durationMs],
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
    ],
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
  output: ProcessorOutput,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{ id: string }>(
      `SELECT id FROM jobs
       WHERE id=$1 AND project_id=$2 AND user_id=$3 AND type='separate' AND status='running'
       FOR UPDATE`,
      [payload.jobId, payload.projectId, payload.userId],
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
      [payload.jobId, JSON.stringify(outputJson)],
    );
    const updatedProject = await client.query(
      `UPDATE projects SET status='ready',updated_at=NOW()
       WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL`,
      [payload.projectId, payload.userId],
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

export async function markTranscriptionJobSucceeded(
  pool: Pool,
  payload: TranscriptionPayload,
  output: TranscriptionOutput,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{ id: string }>(
      `SELECT id FROM jobs
       WHERE id=$1 AND project_id=$2 AND user_id=$3 AND type='transcribe_lyrics' AND status='running'
       FOR UPDATE`,
      [payload.jobId, payload.projectId, payload.userId],
    );
    if (!jobResult.rows[0]) {
      throw new Error("Job is no longer running; refusing to persist transcription output");
    }

    await client.query(
      `INSERT INTO project_lyrics (project_id, content, language, source, segments_json)
       VALUES ($1,$2,$3,'ai',$4::jsonb)
       ON CONFLICT (project_id) DO UPDATE
         SET content=EXCLUDED.content,
             language=EXCLUDED.language,
             source='ai',
             segments_json=EXCLUDED.segments_json,
             updated_at=NOW()`,
      [payload.projectId, output.text, output.language, JSON.stringify(output.segments)],
    );

    const outputJson = {
      language: output.language,
      segmentCount: output.segments.length,
      textLength: output.text.length,
    };
    const updatedJob = await client.query(
      `UPDATE jobs
       SET status='succeeded',output_json=$2::jsonb,error_code=NULL,error_message=NULL,
           finished_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND status='running'`,
      [payload.jobId, JSON.stringify(outputJson)],
    );
    if (updatedJob.rowCount !== 1) {
      throw new Error("Could not finalize the transcription job");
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
  options: { updateProjectStatus?: boolean } = {},
): Promise<void> {
  const updateProjectStatus = options.updateProjectStatus ?? true;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<{ project_id: string }>(
      `UPDATE jobs
       SET status='failed',error_code=$2,error_message=$3,finished_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND status IN ('queued','running')
       RETURNING project_id`,
      [payload.jobId, errorCode.slice(0, 100), errorMessage.slice(0, 2000)],
    );
    const projectId = result.rows[0]?.project_id ?? payload.projectId;
    if (updateProjectStatus && projectId) {
      await client.query(
        `UPDATE projects SET status='failed',updated_at=NOW()
         WHERE id=$1 AND status<>'ready'`,
        [projectId],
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
