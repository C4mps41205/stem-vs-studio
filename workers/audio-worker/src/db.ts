import { Pool, type PoolClient } from "pg";
import { UnrecoverableError } from "bullmq";
import type {
  ChordAnalysisOutput,
  ChordAnalysisPayload,
  LyricsAnalysisOutput,
  LyricsAnalysisPayload,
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
  timeline_version_id: string | null;
  file_object_id: string | null;
  stem_kind: string | null;
  track_name: string | null;
  source_file_id: string | null;
  vocals_object_key: string | null;
  vocals_file_id: string | null;
  separation_model: string | null;
};

const stemOrder: Record<ProcessedStem["stemKind"], number> = {
  vocals: 0,
  drums: 1,
  bass: 2,
  guitar: 3,
  piano: 4,
  other: 5,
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
            f.object_key AS source_object_key,f.upload_status,j.input_json->>'model' AS model,
            j.timeline_version_id,j.input_json->>'fileObjectId' AS file_object_id,
            j.input_json->>'stemKind' AS stem_kind,j.input_json->>'trackName' AS track_name,
            j.input_json->>'sourceFileId' AS source_file_id,
            j.input_json->>'vocalsObjectKey' AS vocals_object_key,
            j.input_json->>'vocalsFileId' AS vocals_file_id,
            j.input_json->>'separationModel' AS separation_model
     FROM jobs j
     LEFT JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
     LEFT JOIN file_objects f ON f.owner_user_id=j.user_id AND f.id =
       CASE
         WHEN j.type='analyze_chords' THEN (j.input_json->>'fileObjectId')::uuid
         WHEN j.type='transcribe_lyrics' THEN (j.input_json->>'vocalsFileId')::uuid
         ELSE p.source_file_id
       END
     WHERE j.type IN ('separate','analyze_tempo','render_export','analyze_chords','transcribe_lyrics') AND (
       j.status='queued' OR
       (j.status='running' AND j.updated_at < NOW() - ($1 * INTERVAL '1 second'))
     )
     ORDER BY j.created_at`,
    [staleRunningSeconds]
  );
  return result.rows;
}

export type JobRunningPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey?: string;
  model?: string;
  type?: string;
};

export async function markJobRunning(pool: Pool, payload: JobRunningPayload): Promise<boolean> {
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
    if (row.project_id !== payload.projectId || row.user_id !== payload.userId) {
      throw new UnrecoverableError("Job payload does not match its project and uploaded source");
    }
    if (payload.type && row.type !== payload.type) {
      throw new UnrecoverableError("Job type does not match");
    }
    if (
      payload.sourceObjectKey !== undefined &&
      row.source_object_key !== payload.sourceObjectKey
    ) {
      throw new UnrecoverableError("Job source object key does not match");
    }
    if (payload.model !== undefined && row.model !== payload.model) {
      throw new UnrecoverableError("Job model does not match");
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

export async function markChordJobRunning(
  pool: Pool,
  payload: ChordAnalysisPayload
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
      file_object_id: string | null;
      stem_kind: string | null;
      track_name: string | null;
    }>(
      `SELECT j.status,j.project_id,j.user_id,j.type,
              f.object_key AS source_object_key,f.upload_status,
              j.input_json->>'fileObjectId' AS file_object_id,
              j.input_json->>'stemKind' AS stem_kind,
              j.input_json->>'trackName' AS track_name
       FROM jobs j
       JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
       JOIN file_objects f ON f.id=(j.input_json->>'fileObjectId')::uuid AND f.owner_user_id=j.user_id
       LEFT JOIN tracks t ON t.project_id=p.id AND t.source_file_id=f.id
       WHERE j.id=$1 AND (p.source_file_id=f.id OR t.id IS NOT NULL)
       FOR UPDATE OF j,p`,
      [payload.jobId]
    );
    const row = result.rows[0];
    if (!row) {
      throw new UnrecoverableError("Job, project, or audio file was not found");
    }
    if (
      row.project_id !== payload.projectId ||
      row.user_id !== payload.userId ||
      row.type !== "analyze_chords" ||
      row.source_object_key !== payload.sourceObjectKey ||
      row.file_object_id !== payload.fileObjectId ||
      (row.stem_kind ?? null) !== payload.stemKind ||
      row.track_name !== payload.trackName ||
      row.upload_status !== "uploaded"
    ) {
      throw new UnrecoverableError("Job payload does not match its project and audio file");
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

export async function markChordJobSucceeded(
  pool: Pool,
  payload: ChordAnalysisPayload,
  output: ChordAnalysisOutput
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{ id: string }>(
      `SELECT j.id FROM jobs j
       JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
       JOIN file_objects f ON f.id=(j.input_json->>'fileObjectId')::uuid AND f.owner_user_id=j.user_id
       LEFT JOIN tracks t ON t.project_id=p.id AND t.source_file_id=f.id
       WHERE j.id=$1 AND j.project_id=$2 AND j.user_id=$3
         AND j.type='analyze_chords' AND j.status='running'
         AND (p.source_file_id=f.id OR t.id IS NOT NULL)
       FOR UPDATE OF j`,
      [payload.jobId, payload.projectId, payload.userId]
    );
    if (!jobResult.rows[0]) {
      throw new Error("Job is no longer running; refusing to persist chord analysis");
    }

    await client.query(
      `INSERT INTO chord_analyses
         (project_id,user_id,file_object_id,stem_kind,track_name,model,chords_json,confidence,duration_ms,updated_at)
       VALUES ($1,$2,$3,$4::stem_kind,$5,$6,$7::jsonb,$8,$9,NOW())
       ON CONFLICT (file_object_id,model) DO UPDATE SET
         project_id=EXCLUDED.project_id,user_id=EXCLUDED.user_id,stem_kind=EXCLUDED.stem_kind,
         track_name=EXCLUDED.track_name,chords_json=EXCLUDED.chords_json,
         confidence=EXCLUDED.confidence,duration_ms=EXCLUDED.duration_ms,updated_at=NOW()`,
      [
        payload.projectId,
        payload.userId,
        payload.fileObjectId,
        payload.stemKind,
        payload.trackName,
        output.model,
        JSON.stringify(output.chords),
        output.confidence,
        output.durationMs,
      ]
    );

    const updatedJob = await client.query(
      `UPDATE jobs
       SET status='succeeded',output_json=$2::jsonb,error_code=NULL,error_message=NULL,
           finished_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND status='running'`,
      [payload.jobId, JSON.stringify(output)]
    );
    if (updatedJob.rowCount !== 1) {
      throw new Error("Could not finalize the chord analysis job");
    }
    await client.query("COMMIT");
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}

export async function markLyricsJobRunning(
  pool: Pool,
  payload: LyricsAnalysisPayload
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
      source_file_id: string | null;
      vocals_object_key: string | null;
      vocals_file_id: string | null;
      separation_model: string | null;
    }>(
      `SELECT j.status,j.project_id,j.user_id,j.type,
              j.input_json->>'sourceObjectKey' AS source_object_key,
              f.object_key AS vocals_object_key,f.upload_status,
              j.input_json->>'sourceFileId' AS source_file_id,
              j.input_json->>'vocalsFileId' AS vocals_file_id,
              j.input_json->>'separationModel' AS separation_model
       FROM jobs j
       JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
       JOIN file_objects f ON f.id=(j.input_json->>'vocalsFileId')::uuid AND f.owner_user_id=j.user_id
       WHERE j.id=$1 AND p.source_file_id=(j.input_json->>'sourceFileId')::uuid
       FOR UPDATE OF j,p`,
      [payload.jobId]
    );
    const row = result.rows[0];
    if (!row) {
      throw new UnrecoverableError("Job, project, or vocals audio file was not found");
    }
    if (
      row.project_id !== payload.projectId ||
      row.user_id !== payload.userId ||
      row.type !== "transcribe_lyrics" ||
      row.source_object_key !== payload.sourceObjectKey ||
      row.source_file_id !== payload.sourceFileId ||
      row.vocals_object_key !== payload.vocalsObjectKey ||
      row.vocals_file_id !== payload.vocalsFileId ||
      (row.separation_model ?? null) !== payload.separationModel ||
      row.upload_status !== "uploaded"
    ) {
      throw new UnrecoverableError("Job payload does not match its project and vocals file");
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

export async function markLyricsJobSucceeded(
  pool: Pool,
  payload: LyricsAnalysisPayload,
  output: LyricsAnalysisOutput
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{ id: string }>(
      `SELECT j.id FROM jobs j
       JOIN projects p ON p.id=j.project_id AND p.user_id=j.user_id AND p.deleted_at IS NULL
       JOIN file_objects f ON f.id=(j.input_json->>'sourceFileId')::uuid AND f.owner_user_id=j.user_id
       WHERE j.id=$1 AND j.project_id=$2 AND j.user_id=$3
         AND j.type='transcribe_lyrics' AND j.status='running' AND p.source_file_id=f.id
       FOR UPDATE OF j`,
      [payload.jobId, payload.projectId, payload.userId]
    );
    if (!jobResult.rows[0]) {
      throw new Error("Job is no longer running; refusing to persist lyrics analysis");
    }

    await client.query(
      `INSERT INTO project_lyrics
         (project_id,content,language,source,segments_json,source_file_id,vocals_file_id,
          separation_model,analysis_model)
       VALUES ($1,$2,$3,'ai',$4::jsonb,$5,$6,$7,$8)
       ON CONFLICT (project_id) DO UPDATE SET
         content=EXCLUDED.content,language=EXCLUDED.language,source='ai',
         segments_json=EXCLUDED.segments_json,source_file_id=EXCLUDED.source_file_id,
         vocals_file_id=EXCLUDED.vocals_file_id,separation_model=EXCLUDED.separation_model,
         analysis_model=EXCLUDED.analysis_model,updated_at=NOW()`,
      [
        payload.projectId,
        output.text,
        output.language,
        JSON.stringify(output.segments),
        payload.sourceFileId,
        payload.vocalsFileId,
        payload.separationModel,
        output.model,
      ]
    );

    const updatedJob = await client.query(
      `UPDATE jobs
       SET status='succeeded',output_json=$2::jsonb,error_code=NULL,error_message=NULL,
           finished_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND status='running'`,
      [payload.jobId, JSON.stringify(output)]
    );
    if (updatedJob.rowCount !== 1) {
      throw new Error("Could not finalize the lyrics analysis job");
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

export type TimelineVersionForExport = {
  id: string;
  project_id: string;
  bpm: number | null;
  beat_offset_ms: number;
  time_signature_num: number;
  time_signature_den: number;
  click_settings_json: unknown;
};

export type StemForExport = {
  object_key: string;
  name: string;
  stem_kind: string;
};

export async function getTimelineVersionForExport(
  pool: Pool,
  projectId: string,
  timelineVersionId: string
): Promise<TimelineVersionForExport | null> {
  const result = await pool.query<TimelineVersionForExport>(
    `SELECT id, project_id, bpm, beat_offset_ms, time_signature_num, time_signature_den,
            click_settings_json
     FROM timeline_versions
     WHERE id=$1 AND project_id=$2
     LIMIT 1`,
    [timelineVersionId, projectId]
  );
  return result.rows[0] ?? null;
}

export async function getStemsForExport(pool: Pool, projectId: string): Promise<StemForExport[]> {
  const result = await pool.query<StemForExport>(
    `SELECT fo.object_key, t.name, t.stem_kind
     FROM tracks t
     JOIN file_objects fo ON fo.id = t.source_file_id
     WHERE t.project_id=$1 AND t.type='stem' AND fo.upload_status='uploaded' AND fo.deleted_at IS NULL
     ORDER BY t.display_order`,
    [projectId]
  );
  return result.rows;
}

export async function createExportFileObject(
  client: PoolClient,
  userId: string,
  bucket: string,
  objectKey: string,
  mimeType: string,
  sizeBytes: number
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO file_objects
       (owner_user_id, bucket, object_key, purpose, mime_type, size_bytes, upload_status)
     VALUES ($1, $2, $3, 'export_zip', $4, $5, 'uploaded')
     RETURNING id`,
    [userId, bucket, objectKey, mimeType, sizeBytes]
  );
  return result.rows[0].id;
}

export async function createExportRecord(
  client: PoolClient,
  projectId: string,
  timelineVersionId: string,
  jobId: string,
  fileObjectId: string,
  expiresAt: Date | null
): Promise<void> {
  await client.query(
    `INSERT INTO exports
       (project_id, timeline_version_id, job_id, file_object_id, format, expires_at)
     VALUES ($1, $2, $3, $4, 'wav48_24_zip', $5)`,
    [projectId, timelineVersionId, jobId, fileObjectId, expiresAt]
  );
}

export async function markExportJobSucceeded(
  pool: Pool,
  payload: { jobId: string; projectId: string; userId: string; timelineVersionId: string },
  output: { objectKey: string; bucket: string; sizeBytes: number }
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{ id: string }>(
      `SELECT id FROM jobs
       WHERE id=$1 AND project_id=$2 AND user_id=$3 AND type='render_export' AND status='running'
       FOR UPDATE`,
      [payload.jobId, payload.projectId, payload.userId]
    );
    if (!jobResult.rows[0]) {
      throw new Error("Export job is no longer running; refusing to persist output");
    }

    const fileObjectId = await createExportFileObject(
      client,
      payload.userId,
      output.bucket,
      output.objectKey,
      "application/zip",
      output.sizeBytes
    );

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await createExportRecord(
      client,
      payload.projectId,
      payload.timelineVersionId,
      payload.jobId,
      fileObjectId,
      expiresAt
    );

    await client.query(
      `UPDATE jobs
       SET status='succeeded', output_json=$2::jsonb, error_code=NULL, error_message=NULL,
           finished_at=NOW(), updated_at=NOW()
       WHERE id=$1 AND status='running'`,
      [payload.jobId, JSON.stringify({ objectKey: output.objectKey, sizeBytes: output.sizeBytes })]
    );
    await client.query("COMMIT");
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
