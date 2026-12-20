import { randomUUID } from "node:crypto";
import { pool } from "../../db/pool.js";
import { loadEnv } from "../../config.js";
import { fail } from "../../lib/http.js";
import { createUploadUrl, getObjectSize, putObjectBytes } from "../../lib/s3.js";
import { findOwnedProject, mapTrack, type TrackRow } from "./projects.service.js";
import {
  MAX_WAVEFORM_BYTES,
  WAVEFORM_MIME_TYPE,
  type WaveformPeaksInput,
} from "./waveform.schemas.js";
import type {
  CompleteRecordedTrackInput,
  CreateRecordedUploadInput,
  RecordingContentType,
  UpdateTrackInput,
} from "./recorded-tracks.schemas.js";

const env = loadEnv();
const MAX_RECORDED_TRACKS_PER_PROJECT = 20;

const recordingExtensions: Record<RecordingContentType, string> = {
  "audio/wav": ".wav",
  "audio/webm": ".webm",
};

type RecordingFileRow = {
  id: string;
  object_key: string;
  purpose: string;
  size_bytes: string;
  upload_status: string;
};

type TrackOwnerRow = {
  id: string;
  type: string;
  source_file_id: string | null;
};

async function requireOwnedProject(userId: string, projectId: string): Promise<void> {
  const project = await findOwnedProject(userId, projectId);
  if (!project) fail(404, "project_not_found", "Project not found.");
}

function recordingPrefix(userId: string, projectId: string): string {
  return `users/${userId}/projects/${projectId}/recordings/`;
}

async function findOwnedRecordingFile(
  userId: string,
  fileId: string
): Promise<RecordingFileRow | null> {
  const result = await pool.query<RecordingFileRow>(
    `SELECT id, object_key, purpose, size_bytes, upload_status
     FROM file_objects
     WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL
     LIMIT 1`,
    [fileId, userId]
  );
  return result.rows[0] ?? null;
}

async function findRecordedTrackByFile(projectId: string, fileId: string) {
  const existing = await pool.query<TrackRow>(
    `SELECT t.id,t.type,t.stem_kind,t.name,t.display_order,t.volume_db,t.pan,t.is_muted,t.is_solo,
            t.source_file_id,t.start_offset_ms,f.object_key
     FROM tracks t
     LEFT JOIN file_objects f ON f.id=t.source_file_id
     WHERE t.project_id=$1 AND t.source_file_id=$2 AND t.type='recorded'
     LIMIT 1`,
    [projectId, fileId]
  );
  return existing.rows[0] ?? null;
}

export async function createRecordedUpload(
  userId: string,
  projectId: string,
  input: CreateRecordedUploadInput
) {
  await requireOwnedProject(userId, projectId);
  if (input.sizeBytes > env.MAX_RECORDING_BYTES) {
    fail(
      413,
      "recording_too_large",
      `Recording exceeds the ${env.MAX_RECORDING_BYTES} byte limit.`
    );
  }

  const countResult = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM tracks WHERE project_id=$1 AND type='recorded'`,
    [projectId]
  );
  if ((countResult.rows[0]?.count ?? 0) >= MAX_RECORDED_TRACKS_PER_PROJECT) {
    fail(
      409,
      "recorded_track_limit",
      `A project can have at most ${MAX_RECORDED_TRACKS_PER_PROJECT} recorded tracks.`
    );
  }

  const fileId = randomUUID();
  const objectKey = `${recordingPrefix(userId, projectId)}${randomUUID()}${
    recordingExtensions[input.contentType]
  }`;
  await pool.query(
    `INSERT INTO file_objects
       (id, owner_user_id, bucket, object_key, purpose, mime_type, size_bytes, upload_status)
     VALUES ($1,$2,$3,$4,'recorded_track',$5,$6,'pending')`,
    [fileId, userId, env.S3_BUCKET, objectKey, input.contentType, input.sizeBytes]
  );

  // The declared size is signed into the presigned PUT so storage cannot be
  // abused with objects larger than the limit.
  const uploadUrl = await createUploadUrl(objectKey, input.contentType, input.sizeBytes);
  return {
    fileId,
    objectKey,
    uploadUrl,
    method: "PUT",
    headers: { "Content-Type": input.contentType },
    expiresInSeconds: env.UPLOAD_URL_TTL_SECONDS,
  };
}

export async function completeRecordedTrack(
  userId: string,
  projectId: string,
  fileId: string,
  input: CompleteRecordedTrackInput
) {
  await requireOwnedProject(userId, projectId);
  const file = await findOwnedRecordingFile(userId, fileId);
  if (
    !file ||
    file.purpose !== "recorded_track" ||
    !file.object_key.startsWith(recordingPrefix(userId, projectId))
  ) {
    fail(404, "file_not_found", "Recording file not found.");
  }

  if (file.upload_status !== "uploaded") {
    const objectSize = await getObjectSize(file.object_key);
    if (objectSize === null)
      fail(409, "upload_not_found", "The recorded audio was not found in storage.");
    const declaredSize = Number(file.size_bytes);
    if (
      objectSize > env.MAX_RECORDING_BYTES ||
      (Number.isSafeInteger(declaredSize) && objectSize > declaredSize)
    ) {
      fail(
        413,
        "recording_too_large",
        `Recording exceeds the ${env.MAX_RECORDING_BYTES} byte limit.`
      );
    }
    await pool.query(
      `UPDATE file_objects
       SET upload_status='uploaded', size_bytes=$2, checksum_sha256=COALESCE($3, checksum_sha256), updated_at=NOW()
       WHERE id=$1`,
      [fileId, objectSize, input.checksumSha256 ?? null]
    );
  }

  const name = input.name ?? "Recording";
  const startOffsetMs = input.startOffsetMs ?? 0;
  let insertedRows: TrackRow[] = [];
  try {
    const inserted = await pool.query<TrackRow>(
      `INSERT INTO tracks (project_id,type,name,display_order,source_file_id,start_offset_ms)
       SELECT $1,'recorded',$2,COALESCE((SELECT MAX(display_order) FROM tracks WHERE project_id=$1),0)+1,$3,$4
       WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE project_id=$1 AND source_file_id=$3)
         AND (SELECT COUNT(*) FROM tracks WHERE project_id=$1 AND type='recorded') < $5
       RETURNING id,type,stem_kind,name,display_order,volume_db,pan,is_muted,is_solo,source_file_id,start_offset_ms`,
      [projectId, name, fileId, startOffsetMs, MAX_RECORDED_TRACKS_PER_PROJECT]
    );
    insertedRows = inserted.rows;
  } catch (err) {
    // A concurrent completion may have inserted the track first (unique index).
    if ((err as { code?: string }).code !== "23505") throw err;
  }
  if (insertedRows[0]) {
    return mapTrack({ ...insertedRows[0], object_key: file.object_key });
  }

  // Idempotent retry: return the track created by the previous call.
  const existing = await findRecordedTrackByFile(projectId, fileId);
  if (!existing) {
    fail(
      409,
      "recorded_track_limit",
      `A project can have at most ${MAX_RECORDED_TRACKS_PER_PROJECT} recorded tracks.`
    );
  }
  return mapTrack(existing);
}

export async function updateTrack(userId: string, trackId: string, input: UpdateTrackInput) {
  const ownerResult = await pool.query<TrackOwnerRow>(
    `SELECT t.id, t.type, t.source_file_id
     FROM tracks t
     JOIN projects p ON p.id=t.project_id
     WHERE t.id=$1 AND p.user_id=$2 AND p.deleted_at IS NULL
     LIMIT 1`,
    [trackId, userId]
  );
  const track = ownerResult.rows[0];
  if (!track) fail(404, "track_not_found", "Track not found.");
  if (track.type !== "recorded") {
    fail(400, "track_not_editable", "Only recorded tracks can be edited.");
  }

  const assignments: string[] = [];
  const values: Array<string | number | boolean> = [];
  function assign(column: string, value: string | number | boolean) {
    values.push(value);
    assignments.push(`${column}=$${values.length}`);
  }
  if (input.name !== undefined) assign("name", input.name);
  if (input.startOffsetMs !== undefined) assign("start_offset_ms", input.startOffsetMs);
  if (input.volumeDb !== undefined) assign("volume_db", input.volumeDb);
  if (input.pan !== undefined) assign("pan", input.pan);
  if (input.isMuted !== undefined) assign("is_muted", input.isMuted);
  if (input.isSolo !== undefined) assign("is_solo", input.isSolo);
  if (assignments.length === 0)
    fail(400, "validation_error", "At least one field must be provided.");

  values.push(trackId);
  await pool.query(
    `UPDATE tracks SET ${assignments.join(", ")}, updated_at=NOW()
     WHERE id=$${values.length} AND type='recorded'`,
    values
  );

  const updated = await pool.query<TrackRow>(
    `SELECT t.id,t.type,t.stem_kind,t.name,t.display_order,t.volume_db,t.pan,t.is_muted,t.is_solo,
            t.source_file_id,t.start_offset_ms,f.object_key
     FROM tracks t
     LEFT JOIN file_objects f ON f.id=t.source_file_id
     WHERE t.id=$1
     LIMIT 1`,
    [trackId]
  );
  if (!updated.rows[0]) fail(404, "track_not_found", "Track not found.");
  return mapTrack(updated.rows[0]);
}

export async function deleteRecordedTrack(userId: string, trackId: string) {
  const ownerResult = await pool.query<TrackOwnerRow>(
    `SELECT t.id, t.type, t.source_file_id
     FROM tracks t
     JOIN projects p ON p.id=t.project_id
     WHERE t.id=$1 AND p.user_id=$2 AND p.deleted_at IS NULL
     LIMIT 1`,
    [trackId, userId]
  );
  const track = ownerResult.rows[0];
  if (!track) fail(404, "track_not_found", "Track not found.");
  if (track.type !== "recorded") {
    fail(400, "track_not_removable", "Only recorded tracks can be deleted.");
  }

  // Deletes the track and soft deletes both the audio object and its waveform
  // artifact. Physical S3 cleanup is handled by retention outside this route.
  await pool.query(
    `WITH deleted AS (
       DELETE FROM tracks WHERE id=$1 AND type='recorded' RETURNING source_file_id
     ), targets AS (
       SELECT f.object_key FROM file_objects f JOIN deleted d ON f.id = d.source_file_id
     )
     UPDATE file_objects SET deleted_at=NOW(), updated_at=NOW()
     WHERE deleted_at IS NULL AND (
       id IN (SELECT source_file_id FROM deleted WHERE source_file_id IS NOT NULL)
       OR object_key IN (SELECT object_key || '.waveform-v1.json' FROM targets)
     )`,
    [trackId]
  );
  return { id: trackId, deleted: true };
}

export async function storeRecordingWaveform(
  userId: string,
  fileId: string,
  waveform: WaveformPeaksInput
) {
  const file = await findOwnedRecordingFile(userId, fileId);
  if (!file || file.purpose !== "recorded_track" || file.upload_status !== "uploaded") {
    fail(404, "file_not_found", "Recording file not found.");
  }

  const json = JSON.stringify(waveform);
  const sizeBytes = Buffer.byteLength(json, "utf8");
  if (sizeBytes > MAX_WAVEFORM_BYTES) {
    fail(413, "waveform_too_large", `Waveform data exceeds the ${MAX_WAVEFORM_BYTES} byte limit.`);
  }

  const waveformKey = `${file.object_key}.waveform-v1.json`;
  await putObjectBytes(waveformKey, json, WAVEFORM_MIME_TYPE);
  await pool.query(
    `INSERT INTO file_objects (owner_user_id,bucket,object_key,purpose,mime_type,size_bytes,upload_status)
     VALUES ($1,$2,$3,'waveform_peaks',$4,$5,'uploaded')
     ON CONFLICT (bucket, object_key) DO UPDATE
       SET purpose='waveform_peaks', mime_type=EXCLUDED.mime_type, size_bytes=EXCLUDED.size_bytes,
           upload_status='uploaded', deleted_at=NULL, updated_at=NOW()`,
    [userId, env.S3_BUCKET, waveformKey, WAVEFORM_MIME_TYPE, sizeBytes]
  );
  return { fileId, stored: true };
}
