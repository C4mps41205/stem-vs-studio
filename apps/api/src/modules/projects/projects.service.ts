import { randomUUID } from "node:crypto";
import path from "node:path";
import { pool } from "../../db/pool.js";
import { loadEnv } from "../../config.js";
import { HttpError, fail } from "../../lib/http.js";
import {
  createDownloadUrl,
  createUploadUrl,
  getObjectBytes,
  ObjectSizeLimitError,
  objectExists,
} from "../../lib/s3.js";
import { allowedAudioExtensions, type TimelineVersionInput } from "./projects.schemas.js";
import { MAX_WAVEFORM_BYTES, MAX_WAVEFORM_PEAKS, WAVEFORM_MIME_TYPE } from "./waveform.schemas.js";

const env = loadEnv();

type WaveformPeaks = {
  version: 1;
  algorithm: "ffmpeg-mono-peak-v1";
  durationMs: number;
  normalization: "global_peak";
  peaks: number[];
};

type FileObjectRow = {
  id: string;
  object_key: string;
  purpose: string;
  size_bytes: string;
  upload_status: string;
};

type WaveformFileRow = {
  object_key: string;
  mime_type: string;
  size_bytes: string;
  upload_status: string;
};

type ProjectRow = {
  id: string;
  name: string;
  status: string;
  duration_ms: number | null;
  source_file_id: string | null;
  current_timeline_version_id: string | null;
  original_key: string | null;
  pitch_offset: number;
  created_at: Date;
  updated_at: Date;
};

type PlaybackPreferencesRow = {
  original_key: string | null;
  pitch_offset: number;
};

type TimelineRow = {
  id: string;
  version_number: number;
  source: string;
  bpm_mode: string;
  bpm: string | null;
  beat_offset_ms: number;
  time_signature_num: number;
  time_signature_den: number;
  tempo_map_json: unknown;
  click_settings_json: unknown;
};

type TimelineVersionRow = TimelineRow & { project_id: string; created_at: Date };

type MarkerRow = {
  id: string;
  timeline_version_id: string;
  project_id: string;
  label: string;
  position_ms: number;
  bar: number | null;
  beat: number | null;
  color: string | null;
  sort_order: number;
  created_at: Date;
};

type GuideCueRow = {
  id: string;
  project_id: string;
  timeline_version_id: string;
  track_id: string;
  cue_asset_id: string;
  start_ms: number;
  gain_db: string;
  created_at: Date;
  updated_at: Date;
};

export type TrackRow = {
  id: string;
  type: string;
  stem_kind: string | null;
  name: string;
  display_order: number;
  volume_db: string;
  pan: string;
  is_muted: boolean;
  is_solo: boolean;
  source_file_id: string | null;
  start_offset_ms: number;
  object_key: string | null;
};

function sanitizeFileName(fileName: string): string {
  const base = path.basename(fileName).replace(/[^a-zA-Z0-9._-]+/g, "_");
  return base.slice(0, 180) || "source.wav";
}

function mapTimeline(row: TimelineRow | undefined) {
  if (!row) return null;
  return {
    id: row.id,
    versionNumber: row.version_number,
    source: row.source,
    bpmMode: row.bpm_mode,
    bpm: row.bpm === null ? null : Number(row.bpm),
    beatOffsetMs: row.beat_offset_ms,
    timeSignatureNum: row.time_signature_num,
    timeSignatureDen: row.time_signature_den,
    tempoMap: row.tempo_map_json,
    clickSettings: row.click_settings_json,
  };
}

function mapMarker(row: MarkerRow) {
  return {
    id: row.id,
    label: row.label,
    positionMs: row.position_ms,
    bar: row.bar,
    beat: row.beat,
    color: row.color,
    sortOrder: row.sort_order,
  };
}

function mapGuideCue(row: GuideCueRow) {
  return {
    id: row.id,
    trackId: row.track_id,
    cueAssetId: row.cue_asset_id,
    startMs: row.start_ms,
    gainDb: Number(row.gain_db),
  };
}

export function mapTrack(row: TrackRow) {
  return {
    id: row.id,
    type: row.type,
    stemKind: row.stem_kind,
    name: row.name,
    displayOrder: row.display_order,
    volumeDb: Number(row.volume_db),
    pan: Number(row.pan),
    isMuted: row.is_muted,
    isSolo: row.is_solo,
    sourceFileId: row.source_file_id,
    startOffsetMs: row.start_offset_ms,
    objectKey: row.object_key,
  };
}

async function findOwnedFile(userId: string, fileId: string): Promise<FileObjectRow | null> {
  const result = await pool.query<FileObjectRow>(
    `SELECT id, object_key, purpose, size_bytes, upload_status
     FROM file_objects
     WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL
     LIMIT 1`,
    [fileId, userId]
  );
  return result.rows[0] ?? null;
}

export async function findOwnedProject(
  userId: string,
  projectId: string
): Promise<ProjectRow | null> {
  const result = await pool.query<ProjectRow>(
    `SELECT id,name,status,duration_ms,source_file_id,current_timeline_version_id,
            original_key,pitch_offset,created_at,updated_at
     FROM projects
     WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL
     LIMIT 1`,
    [projectId, userId]
  );
  return result.rows[0] ?? null;
}

export async function createUpload(
  userId: string,
  input: { fileName: string; contentType: string; sizeBytes: number }
) {
  const extension = path.extname(input.fileName).toLowerCase();
  if (!allowedAudioExtensions.includes(extension as (typeof allowedAudioExtensions)[number])) {
    fail(400, "unsupported_audio_type", "Unsupported audio file extension.");
  }
  if (!input.contentType.startsWith("audio/") && input.contentType !== "application/octet-stream") {
    fail(400, "unsupported_audio_type", "Unsupported audio content type.");
  }
  if (input.sizeBytes > env.MAX_UPLOAD_BYTES) {
    fail(413, "upload_too_large", `Upload exceeds the ${env.MAX_UPLOAD_BYTES} byte limit.`);
  }

  const fileId = randomUUID();
  const objectKey = `users/${userId}/uploads/${randomUUID()}-${sanitizeFileName(input.fileName)}`;
  await pool.query(
    `INSERT INTO file_objects
       (id, owner_user_id, bucket, object_key, purpose, mime_type, size_bytes, upload_status)
     VALUES ($1,$2,$3,$4,'source_audio',$5,$6,'pending')`,
    [fileId, userId, env.S3_BUCKET, objectKey, input.contentType, input.sizeBytes]
  );
  const uploadUrl = await createUploadUrl(objectKey, input.contentType);
  return {
    fileId,
    objectKey,
    uploadUrl,
    method: "PUT",
    headers: { "Content-Type": input.contentType },
    expiresInSeconds: env.UPLOAD_URL_TTL_SECONDS,
  };
}

export async function completeUpload(userId: string, fileId: string, checksumSha256?: string) {
  const file = await findOwnedFile(userId, fileId);
  if (!file || file.purpose !== "source_audio")
    fail(404, "file_not_found", "File object not found.");
  if (file.upload_status !== "uploaded") {
    const exists = await objectExists(file.object_key);
    if (!exists) fail(409, "upload_not_found", "Uploaded object was not found in storage.");
    await pool.query(
      `UPDATE file_objects
       SET upload_status='uploaded', checksum_sha256=COALESCE($2, checksum_sha256), updated_at=NOW()
       WHERE id=$1`,
      [fileId, checksumSha256 ?? null]
    );
  }
  return { id: file.id, objectKey: file.object_key, status: "uploaded" };
}

export async function createProject(
  userId: string,
  input: { name: string; fileId: string }
): Promise<Record<string, unknown>> {
  const file = await findOwnedFile(userId, input.fileId);
  if (!file || file.upload_status !== "uploaded") {
    fail(400, "invalid_source_file", "Source file is missing or was not uploaded.");
  }

  const projectId = randomUUID();
  const timelineId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO projects (id, user_id, name, source_file_id, status)
       VALUES ($1,$2,$3,$4,'draft')`,
      [projectId, userId, input.name, input.fileId]
    );
    await client.query(
      `INSERT INTO timeline_versions
         (id, project_id, version_number, source, bpm_mode, bpm, beat_offset_ms, created_by_user_id)
       VALUES ($1,$2,1,'manual','fixed',120,0,$3)`,
      [timelineId, projectId, userId]
    );
    await client.query(`UPDATE projects SET current_timeline_version_id=$1 WHERE id=$2`, [
      timelineId,
      projectId,
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  const project = await getProject(userId, projectId);
  return project as Record<string, unknown>;
}

export async function listProjects(userId: string) {
  const result = await pool.query<ProjectRow>(
    `SELECT id,name,status,duration_ms,source_file_id,current_timeline_version_id,created_at,updated_at
     FROM projects
     WHERE user_id=$1 AND deleted_at IS NULL
     ORDER BY updated_at DESC`,
    [userId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    durationMs: row.duration_ms,
    sourceFileId: row.source_file_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function getProject(userId: string, projectId: string) {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");

  const timelineResult = await pool.query<TimelineRow>(
    `SELECT id,version_number,source,bpm_mode,bpm,beat_offset_ms,time_signature_num,
            time_signature_den,tempo_map_json,click_settings_json
     FROM timeline_versions
     WHERE id=$1 AND project_id=$2
     LIMIT 1`,
    [project.current_timeline_version_id ?? "", projectId]
  );
  const tracksResult = await pool.query<TrackRow>(
    `SELECT t.id,t.type,t.stem_kind,t.name,t.display_order,t.volume_db,t.pan,t.is_muted,t.is_solo,
            t.source_file_id,t.start_offset_ms,f.object_key
     FROM tracks t
     LEFT JOIN file_objects f ON f.id=t.source_file_id
     WHERE t.project_id=$1
     ORDER BY t.display_order, t.created_at`,
    [projectId]
  );
  return {
    id: project.id,
    name: project.name,
    status: project.status,
    durationMs: project.duration_ms,
    sourceFileId: project.source_file_id,
    originalKey: project.original_key,
    pitchOffset: project.pitch_offset,
    createdAt: project.created_at,
    updatedAt: project.updated_at,
    timeline: mapTimeline(timelineResult.rows[0]),
    tracks: tracksResult.rows.map(mapTrack),
  };
}

export async function updatePlaybackPreferences(
  userId: string,
  projectId: string,
  input: { originalKey?: string | null; pitchOffset?: number }
): Promise<{ originalKey: string | null; pitchOffset: number }> {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");

  const assignments: string[] = [];
  const values: Array<string | number | null> = [];
  if (input.originalKey !== undefined) {
    values.push(input.originalKey);
    assignments.push(`original_key=$${values.length}`);
  }
  if (input.pitchOffset !== undefined) {
    values.push(input.pitchOffset);
    assignments.push(`pitch_offset=$${values.length}`);
  }
  if (assignments.length === 0) {
    return { originalKey: project.original_key, pitchOffset: project.pitch_offset };
  }

  values.push(projectId, userId);
  const result = await pool.query<PlaybackPreferencesRow>(
    `UPDATE projects
     SET ${assignments.join(", ")}
     WHERE id=$${values.length - 1} AND user_id=$${values.length} AND deleted_at IS NULL
     RETURNING original_key, pitch_offset`,
    values
  );
  const updated = result.rows[0];
  if (!updated) fail(404, "project_not_found", "Project not found.");
  return { originalKey: updated.original_key, pitchOffset: updated.pitch_offset };
}

export async function getFileDownloadUrl(userId: string, fileId: string) {
  const file = await findOwnedFile(userId, fileId);
  if (!file) fail(404, "file_not_found", "File object not found.");
  if (file.upload_status !== "uploaded") {
    fail(409, "file_not_ready", "File object is not ready for download.");
  }
  if (!(await objectExists(file.object_key))) {
    fail(404, "file_not_found", "File object was not found in storage.");
  }
  const url = await createDownloadUrl(file.object_key);
  return { fileId, objectKey: file.object_key, url, expiresInSeconds: env.FILE_URL_TTL_SECONDS };
}

function parseWaveformPeaks(value: unknown): WaveformPeaks | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const waveform = value as Record<string, unknown>;
  if (
    waveform.version !== 1 ||
    waveform.algorithm !== "ffmpeg-mono-peak-v1" ||
    waveform.normalization !== "global_peak" ||
    typeof waveform.durationMs !== "number" ||
    !Number.isSafeInteger(waveform.durationMs) ||
    waveform.durationMs <= 0 ||
    !Array.isArray(waveform.peaks) ||
    waveform.peaks.length < 1 ||
    waveform.peaks.length > MAX_WAVEFORM_PEAKS ||
    !waveform.peaks.every(
      (peak) => typeof peak === "number" && Number.isFinite(peak) && peak >= 0 && peak <= 1
    )
  ) {
    return null;
  }
  const maximum = Math.max(...waveform.peaks);
  if (maximum !== 0 && maximum !== 1) return null;
  return {
    version: 1,
    algorithm: "ffmpeg-mono-peak-v1",
    durationMs: waveform.durationMs,
    normalization: "global_peak",
    peaks: waveform.peaks,
  };
}

export async function getFileWaveform(userId: string, fileId: string) {
  const audioFile = await findOwnedFile(userId, fileId);
  if (!audioFile || !["source_audio", "stem", "recorded_track"].includes(audioFile.purpose)) {
    fail(404, "file_not_found", "Audio file object not found.");
  }
  if (audioFile.upload_status !== "uploaded") {
    fail(409, "file_not_ready", "Audio file object is not ready.");
  }

  const waveformObjectKey = `${audioFile.object_key}.waveform-v1.json`;
  const artifactResult = await pool.query<WaveformFileRow>(
    `SELECT object_key,mime_type,size_bytes,upload_status
     FROM file_objects
     WHERE owner_user_id=$1 AND bucket=$2 AND object_key=$3
       AND purpose='waveform_peaks' AND deleted_at IS NULL
     LIMIT 1`,
    [userId, env.S3_BUCKET, waveformObjectKey]
  );
  const artifact = artifactResult.rows[0];
  if (
    !artifact ||
    artifact.upload_status !== "uploaded" ||
    artifact.mime_type !== WAVEFORM_MIME_TYPE
  ) {
    fail(404, "waveform_not_found", "Waveform data is not available for this audio file.");
  }

  const artifactSize = Number(artifact.size_bytes);
  if (
    !Number.isSafeInteger(artifactSize) ||
    artifactSize <= 0 ||
    artifactSize > MAX_WAVEFORM_BYTES
  ) {
    fail(502, "waveform_invalid", "Stored waveform artifact has an invalid size.");
  }

  let bytes: Uint8Array | null;
  try {
    bytes = await getObjectBytes(artifact.object_key, MAX_WAVEFORM_BYTES);
  } catch (error) {
    if (error instanceof ObjectSizeLimitError) {
      fail(502, "waveform_invalid", "Stored waveform artifact exceeds the size limit.");
    }
    throw error;
  }
  if (!bytes) {
    fail(404, "waveform_not_found", "Waveform data is not available for this audio file.");
  }
  if (bytes.byteLength !== artifactSize) {
    fail(502, "waveform_invalid", "Stored waveform artifact size does not match its file record.");
  }

  let waveformValue: unknown;
  try {
    waveformValue = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    fail(502, "waveform_invalid", "Stored waveform artifact is not valid JSON.");
  }
  const waveform = parseWaveformPeaks(waveformValue);
  if (!waveform) {
    fail(502, "waveform_invalid", "Stored waveform artifact does not match the supported format.");
  }
  return { fileId, waveform };
}

export async function getSourceObjectKey(userId: string, projectId: string): Promise<string> {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
  if (!project.source_file_id) fail(400, "source_file_missing", "Project has no source file.");
  const file = await findOwnedFile(userId, project.source_file_id);
  if (!file || file.upload_status !== "uploaded") {
    fail(400, "source_file_missing", "Project source file is not available.");
  }
  return file.object_key;
}

export async function createTimelineVersion(
  userId: string,
  projectId: string,
  input: TimelineVersionInput
) {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
  let versionRow: TimelineVersionRow | undefined;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query<{ id: string }>(
      `SELECT id FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR UPDATE`,
      [projectId, userId]
    );
    if (!locked.rows[0]) fail(404, "project_not_found", "Project not found.");

    const next = await client.query<{ version_number: number }>(
      `SELECT COALESCE(MAX(version_number),0)+1 AS version_number FROM timeline_versions WHERE project_id=$1`,
      [projectId]
    );
    const inserted = await client.query<TimelineVersionRow>(
      `INSERT INTO timeline_versions
         (project_id,version_number,source,bpm_mode,bpm,beat_offset_ms,time_signature_num,
          time_signature_den,tempo_map_json,click_settings_json,created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11)
       RETURNING ${TIMELINE_VERSION_COLUMNS}`,
      [
        projectId,
        next.rows[0]!.version_number,
        input.source,
        input.bpmMode,
        input.bpm ?? null,
        input.beatOffsetMs,
        input.timeSignatureNum,
        input.timeSignatureDen,
        JSON.stringify(input.tempoMap),
        JSON.stringify(input.clickSettings),
        userId,
      ]
    );
    versionRow = inserted.rows[0]!;
    const versionId = versionRow.id;

    if (input.markers.length > 0) {
      const placeholders: string[] = [];
      const params: unknown[] = [versionId, projectId];
      input.markers.forEach((marker, index) => {
        const base = 2 + index * 6;
        placeholders.push(
          `($1,$2,$${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6})`
        );
        params.push(
          marker.label,
          marker.positionMs,
          marker.bar ?? null,
          marker.beat ?? null,
          marker.color ?? null,
          marker.sortOrder ?? index
        );
      });
      await client.query(
        `INSERT INTO timeline_markers
           (timeline_version_id,project_id,label,position_ms,bar,beat,color,sort_order)
         VALUES ${placeholders.join(",")}`,
        params
      );
    }

    if (input.guideCues.length > 0) {
      const trackIds = [...new Set(input.guideCues.map((cue) => cue.trackId))];
      const tracks = await client.query<{ id: string }>(
        `SELECT id FROM tracks WHERE project_id=$1 AND type='guide' AND id = ANY($2::uuid[])`,
        [projectId, trackIds]
      );
      if (tracks.rows.length !== trackIds.length) {
        fail(400, "invalid_guide_cue", "Guide cue track must be a guide track of this project.");
      }
      const assetIds = [...new Set(input.guideCues.map((cue) => cue.cueAssetId))];
      const assets = await client.query<{ id: string }>(
        `SELECT id FROM cue_assets WHERE is_active=TRUE AND id = ANY($1::uuid[])`,
        [assetIds]
      );
      if (assets.rows.length !== assetIds.length) {
        fail(400, "invalid_guide_cue", "Guide cue asset is not available.");
      }
      const placeholders: string[] = [];
      const params: unknown[] = [projectId, versionId];
      input.guideCues.forEach((cue, index) => {
        const base = 2 + index * 4;
        placeholders.push(`($1,$2,$${base + 1},$${base + 2},$${base + 3},$${base + 4})`);
        params.push(cue.trackId, cue.cueAssetId, cue.startMs, cue.gainDb ?? 0);
      });
      await client.query(
        `INSERT INTO guide_cues
           (project_id,timeline_version_id,track_id,cue_asset_id,start_ms,gain_db)
         VALUES ${placeholders.join(",")}`,
        params
      );
    }

    await client.query(
      `UPDATE projects SET current_timeline_version_id=$1, updated_at=NOW() WHERE id=$2`,
      [versionId, projectId]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  if (!versionRow) throw new HttpError(500, "internal_error", "Timeline version was not created.");
  return await loadTimelineDetail(versionRow);
}

export async function setCurrentTimelineVersion(
  userId: string,
  projectId: string,
  timelineVersionId: string
) {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
  const version = await pool.query<TimelineVersionRow>(
    `SELECT ${TIMELINE_VERSION_COLUMNS} FROM timeline_versions WHERE id=$1 AND project_id=$2 LIMIT 1`,
    [timelineVersionId, projectId]
  );
  const row = version.rows[0];
  if (!row) fail(404, "timeline_not_found", "Timeline version not found.");
  await pool.query(
    `UPDATE projects SET current_timeline_version_id=$1, updated_at=NOW()
     WHERE id=$2 AND user_id=$3 AND deleted_at IS NULL`,
    [timelineVersionId, projectId, userId]
  );
  return await loadTimelineDetail(row);
}

const TIMELINE_VERSION_COLUMNS = `id,project_id,version_number,source,bpm_mode,bpm,beat_offset_ms,
  time_signature_num,time_signature_den,tempo_map_json,click_settings_json,created_at`;

async function loadTimelineDetail(row: TimelineVersionRow) {
  const [markers, guideCues] = await Promise.all([
    pool.query<MarkerRow>(
      `SELECT id,timeline_version_id,project_id,label,position_ms,bar,beat,color,sort_order,created_at
       FROM timeline_markers
       WHERE timeline_version_id=$1 AND project_id=$2
       ORDER BY position_ms, sort_order, id`,
      [row.id, row.project_id]
    ),
    pool.query<GuideCueRow>(
      `SELECT id,project_id,timeline_version_id,track_id,cue_asset_id,start_ms,gain_db,created_at,updated_at
       FROM guide_cues
       WHERE timeline_version_id=$1 AND project_id=$2
       ORDER BY start_ms, id`,
      [row.id, row.project_id]
    ),
  ]);
  return {
    ...(mapTimeline(row) as NonNullable<ReturnType<typeof mapTimeline>>),
    projectId: row.project_id,
    createdAt: row.created_at,
    markers: markers.rows.map(mapMarker),
    guideCues: guideCues.rows.map(mapGuideCue),
  };
}

export async function getTimelineVersion(userId: string, projectId: string) {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");

  const row = project.current_timeline_version_id
    ? (
        await pool.query<TimelineVersionRow>(
          `SELECT ${TIMELINE_VERSION_COLUMNS} FROM timeline_versions WHERE id=$1 AND project_id=$2 LIMIT 1`,
          [project.current_timeline_version_id, projectId]
        )
      ).rows[0]
    : (
        await pool.query<TimelineVersionRow>(
          `SELECT ${TIMELINE_VERSION_COLUMNS} FROM timeline_versions WHERE project_id=$1 ORDER BY version_number DESC LIMIT 1`,
          [projectId]
        )
      ).rows[0];
  if (!row) fail(404, "timeline_not_found", "This project has no timeline version yet.");
  return await loadTimelineDetail(row);
}

export async function listTimelineVersions(userId: string, projectId: string, limit = 20) {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
  const result = await pool.query<TimelineVersionRow>(
    `SELECT ${TIMELINE_VERSION_COLUMNS} FROM timeline_versions
     WHERE project_id=$1 ORDER BY version_number DESC LIMIT $2`,
    [projectId, limit]
  );
  return result.rows.map((row) => ({
    ...(mapTimeline(row) as NonNullable<ReturnType<typeof mapTimeline>>),
    projectId: row.project_id,
    createdAt: row.created_at,
  }));
}

export async function getExportDownloadUrl(userId: string, exportId: string) {
  const result = await pool.query<{
    id: string;
    file_object_id: string;
    object_key: string;
    upload_status: string;
    expires_at: Date | null;
  }>(
    `SELECT e.id, e.file_object_id, fo.object_key, fo.upload_status, e.expires_at
     FROM exports e
     JOIN projects p ON p.id = e.project_id
     JOIN file_objects fo ON fo.id = e.file_object_id
     WHERE e.id=$1 AND p.user_id=$2 AND p.deleted_at IS NULL AND fo.owner_user_id=$2 AND fo.deleted_at IS NULL
     LIMIT 1`,
    [exportId, userId]
  );
  const row = result.rows[0];
  if (!row) fail(404, "export_not_found", "Export not found.");
  if (row.expires_at && row.expires_at.getTime() <= Date.now()) {
    fail(410, "export_expired", "This export has expired. Request a new export.");
  }
  if (row.upload_status !== "uploaded" || !(await objectExists(row.object_key))) {
    fail(404, "export_not_found", "Export file is not available.");
  }
  const url = await createDownloadUrl(row.object_key);
  return {
    exportId: row.id,
    fileId: row.file_object_id,
    url,
    expiresInSeconds: env.FILE_URL_TTL_SECONDS,
    expiresAt: row.expires_at,
  };
}

export async function getLatestExport(userId: string, projectId: string) {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
  const result = await pool.query<{
    id: string;
    project_id: string;
    timeline_version_id: string;
    job_id: string;
    file_object_id: string;
    format: string;
    created_at: Date;
    expires_at: Date | null;
  }>(
    `SELECT e.id,e.project_id,e.timeline_version_id,e.job_id,e.file_object_id,e.format,e.created_at,e.expires_at
     FROM exports e
     WHERE e.project_id=$1
     ORDER BY e.created_at DESC
     LIMIT 1`,
    [projectId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    timelineVersionId: row.timeline_version_id,
    jobId: row.job_id,
    fileObjectId: row.file_object_id,
    format: row.format,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    expired: row.expires_at ? row.expires_at.getTime() <= Date.now() : false,
  };
}

export async function getChordAnalyses(userId: string, projectId: string) {
  await getProject(userId, projectId);
  const result = await pool.query<{
    file_object_id: string;
    stem_kind: string | null;
    track_name: string;
    model: string;
    chords_json: unknown;
    confidence: string | number;
    duration_ms: number;
    updated_at: Date;
  }>(
    `SELECT file_object_id,stem_kind,track_name,model,chords_json,confidence,duration_ms,updated_at
     FROM chord_analyses
     WHERE project_id=$1 AND user_id=$2
     ORDER BY updated_at DESC`,
    [projectId, userId]
  );
  return result.rows.map((row) => ({
    fileObjectId: row.file_object_id,
    stemKind: row.stem_kind,
    trackName: row.track_name,
    model: row.model,
    chords: row.chords_json,
    confidence: Number(row.confidence),
    durationMs: row.duration_ms,
    analyzedAt: row.updated_at,
  }));
}

export function isMissingProjectError(err: unknown): boolean {
  return err instanceof HttpError && err.status === 404;
}
