import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  createUploadUrl: vi.fn(),
  getObjectSize: vi.fn(),
  objectExists: vi.fn(),
  putObjectBytes: vi.fn(),
  env: {
    MAX_RECORDING_BYTES: 1000,
    UPLOAD_URL_TTL_SECONDS: 900,
    S3_BUCKET: "test-bucket",
  },
}));

vi.mock("../../db/pool.js", () => ({
  pool: { query: mocks.query },
}));

vi.mock("../../config.js", () => ({
  loadEnv: () => mocks.env,
}));

vi.mock("../../lib/s3.js", () => ({
  createDownloadUrl: vi.fn(),
  createUploadUrl: mocks.createUploadUrl,
  getObjectBytes: vi.fn(),
  getObjectSize: mocks.getObjectSize,
  objectExists: mocks.objectExists,
  putObjectBytes: mocks.putObjectBytes,
  ObjectSizeLimitError: class ObjectSizeLimitError extends Error {},
}));

import {
  completeRecordedTrack,
  createRecordedUpload,
  deleteRecordedTrack,
  storeRecordingWaveform,
  updateTrack,
} from "./recorded-tracks.service.js";
import type { WaveformPeaksInput } from "./waveform.schemas.js";

const userId = "00000000-0000-0000-0000-000000000001";
const otherUserId = "00000000-0000-0000-0000-000000000002";
const projectId = "00000000-0000-0000-0000-000000000003";
const fileId = "00000000-0000-0000-0000-000000000004";
const trackId = "00000000-0000-0000-0000-000000000005";

const objectKey = `users/${userId}/projects/${projectId}/recordings/take.wav`;

function trackRow(overrides: Record<string, unknown> = {}) {
  return {
    id: trackId,
    type: "recorded",
    stem_kind: null,
    name: "Recording",
    display_order: 6,
    volume_db: "0",
    pan: "0",
    is_muted: false,
    is_solo: false,
    source_file_id: fileId,
    start_offset_ms: 0,
    object_key: objectKey,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createUploadUrl.mockResolvedValue("http://upload-url");
  mocks.getObjectSize.mockResolvedValue(50);
  mocks.objectExists.mockResolvedValue(true);
  mocks.putObjectBytes.mockResolvedValue(undefined);
});

describe("createRecordedUpload", () => {
  it("requires the project to belong to the authenticated user", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      createRecordedUpload(otherUserId, projectId, {
        contentType: "audio/wav",
        sizeBytes: 10,
      })
    ).rejects.toMatchObject({ status: 404, code: "project_not_found" });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  it("rejects a recording above the size limit", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] });

    await expect(
      createRecordedUpload(userId, projectId, {
        contentType: "audio/wav",
        sizeBytes: 1001,
      })
    ).rejects.toMatchObject({ status: 413, code: "recording_too_large" });
    expect(mocks.createUploadUrl).not.toHaveBeenCalled();
  });

  it("rejects when the project already has the maximum number of recorded tracks", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [{ count: 20 }] });

    await expect(
      createRecordedUpload(userId, projectId, {
        contentType: "audio/wav",
        sizeBytes: 10,
      })
    ).rejects.toMatchObject({ status: 409, code: "recorded_track_limit" });
    expect(mocks.createUploadUrl).not.toHaveBeenCalled();
  });

  it("creates a pending recording object and returns a presigned upload", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await createRecordedUpload(userId, projectId, {
      contentType: "audio/wav",
      sizeBytes: 500,
    });

    expect(result.uploadUrl).toBe("http://upload-url");
    expect(result.method).toBe("PUT");
    expect(result.expiresInSeconds).toBe(900);
    expect(result.objectKey).toContain(`users/${userId}/projects/${projectId}/recordings/`);
    expect(result.objectKey.endsWith(".wav")).toBe(true);
    expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("'recorded_track'"), [
      result.fileId,
      userId,
      "test-bucket",
      result.objectKey,
      "audio/wav",
      500,
    ]);
    expect(mocks.createUploadUrl).toHaveBeenCalledWith(result.objectKey, "audio/wav", 500);
  });
});

describe("completeRecordedTrack", () => {
  it("rejects a file stored under another project's prefix", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [
        {
          id: fileId,
          object_key: `users/${userId}/projects/other/recordings/x.wav`,
          purpose: "recorded_track",
          upload_status: "uploaded",
        },
      ],
    });

    await expect(completeRecordedTrack(userId, projectId, fileId, {})).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    });
  });

  it("rejects a file that is not a recorded track", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [{ id: fileId, object_key: objectKey, purpose: "stem", upload_status: "uploaded" }],
    });

    await expect(completeRecordedTrack(userId, projectId, fileId, {})).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    });
  });

  it("rejects when the uploaded object is missing from storage", async () => {
    mocks.getObjectSize.mockResolvedValue(null);
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [
        { id: fileId, object_key: objectKey, purpose: "recorded_track", upload_status: "pending" },
      ],
    });

    await expect(completeRecordedTrack(userId, projectId, fileId, {})).rejects.toMatchObject({
      status: 409,
      code: "upload_not_found",
    });
  });

  it("verifies the object size, marks it uploaded and creates the recorded track", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: fileId,
            object_key: objectKey,
            purpose: "recorded_track",
            size_bytes: "100",
            upload_status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [trackRow({ name: "Guitar take", start_offset_ms: 4200 })] });

    const track = await completeRecordedTrack(userId, projectId, fileId, {
      name: "Guitar take",
      startOffsetMs: 4200,
    });

    expect(track).toMatchObject({
      id: trackId,
      type: "recorded",
      name: "Guitar take",
      startOffsetMs: 4200,
      sourceFileId: fileId,
    });
    expect(mocks.getObjectSize).toHaveBeenCalledWith(objectKey);
    expect(mocks.query).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("upload_status='uploaded'"),
      [fileId, 50, null]
    );
    expect(mocks.query).toHaveBeenNthCalledWith(4, expect.stringContaining("INSERT INTO tracks"), [
      projectId,
      "Guitar take",
      fileId,
      4200,
      20,
    ]);
  });

  it("rejects an object larger than the declared size", async () => {
    mocks.getObjectSize.mockResolvedValue(200);
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [
        {
          id: fileId,
          object_key: objectKey,
          purpose: "recorded_track",
          size_bytes: "100",
          upload_status: "pending",
        },
      ],
    });

    await expect(completeRecordedTrack(userId, projectId, fileId, {})).rejects.toMatchObject({
      status: 413,
      code: "recording_too_large",
    });
  });

  it("re-checks the per-project track limit at completion", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: fileId,
            object_key: objectKey,
            purpose: "recorded_track",
            size_bytes: "100",
            upload_status: "uploaded",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(completeRecordedTrack(userId, projectId, fileId, {})).rejects.toMatchObject({
      status: 409,
      code: "recorded_track_limit",
    });
  });

  it("treats a concurrent duplicate insert as an idempotent retry", async () => {
    const conflict = Object.assign(new Error("duplicate key"), { code: "23505" });
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: fileId,
            object_key: objectKey,
            purpose: "recorded_track",
            size_bytes: "100",
            upload_status: "uploaded",
          },
        ],
      })
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ rows: [trackRow()] });

    await expect(completeRecordedTrack(userId, projectId, fileId, {})).resolves.toMatchObject({
      id: trackId,
    });
  });

  it("is idempotent and returns the existing track on retry", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: fileId,
            object_key: objectKey,
            purpose: "recorded_track",
            upload_status: "uploaded",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [trackRow({ id: "00000000-0000-0000-0000-000000000099" })] });

    const track = await completeRecordedTrack(userId, projectId, fileId, {});

    expect(track.id).toBe("00000000-0000-0000-0000-000000000099");
    expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("t.source_file_id=$2"), [
      projectId,
      fileId,
    ]);
  });
});

describe("updateTrack", () => {
  it("returns 404 for a track owned by another user", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(updateTrack(otherUserId, trackId, { name: "x" })).rejects.toMatchObject({
      status: 404,
      code: "track_not_found",
    });
  });

  it("does not allow editing a stem track", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [{ id: trackId, type: "stem", source_file_id: fileId }],
    });

    await expect(updateTrack(userId, trackId, { name: "x" })).rejects.toMatchObject({
      status: 400,
      code: "track_not_editable",
    });
  });

  it("updates the recorded track and returns it", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: trackId, type: "recorded", source_file_id: fileId }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [trackRow({ name: "Guitar take", is_muted: true })] });

    const track = await updateTrack(userId, trackId, { name: "Guitar take", isMuted: true });

    expect(track).toMatchObject({ name: "Guitar take", isMuted: true });
    expect(mocks.query).toHaveBeenNthCalledWith(2, expect.stringContaining("name=$1"), [
      "Guitar take",
      true,
      trackId,
    ]);
  });
});

describe("deleteRecordedTrack", () => {
  it("returns 404 for an unknown track", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(deleteRecordedTrack(userId, trackId)).rejects.toMatchObject({
      status: 404,
      code: "track_not_found",
    });
  });

  it("does not allow deleting a stem track", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [{ id: trackId, type: "stem", source_file_id: fileId }],
    });

    await expect(deleteRecordedTrack(userId, trackId)).rejects.toMatchObject({
      status: 400,
      code: "track_not_removable",
    });
  });

  it("deletes the track and soft deletes its audio object", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: trackId, type: "recorded", source_file_id: fileId }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(deleteRecordedTrack(userId, trackId)).resolves.toEqual({
      id: trackId,
      deleted: true,
    });
    expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("DELETE FROM tracks"), [
      trackId,
    ]);
    expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("SET deleted_at=NOW()"), [
      trackId,
    ]);
  });
});

describe("storeRecordingWaveform", () => {
  const waveform: WaveformPeaksInput = {
    version: 1,
    algorithm: "ffmpeg-mono-peak-v1",
    normalization: "global_peak",
    durationMs: 1500,
    peaks: [0.1, 1, 0.2],
  };

  it("returns 404 for a file owned by another user", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(storeRecordingWaveform(otherUserId, fileId, waveform)).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    });
    expect(mocks.putObjectBytes).not.toHaveBeenCalled();
  });

  it("returns 404 for a non-recording file", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [{ id: fileId, object_key: objectKey, purpose: "stem", upload_status: "uploaded" }],
    });

    await expect(storeRecordingWaveform(userId, fileId, waveform)).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    });
  });

  it("rejects waveform data above the size limit", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [
        { id: fileId, object_key: objectKey, purpose: "recorded_track", upload_status: "uploaded" },
      ],
    });
    const peaks = Array.from({ length: 2048 }, () => 0.123456789012345);
    const big = { ...waveform, peaks };

    await expect(storeRecordingWaveform(userId, fileId, big)).rejects.toMatchObject({
      status: 413,
      code: "waveform_too_large",
    });
    expect(mocks.putObjectBytes).not.toHaveBeenCalled();
  });

  it("stores the peaks beside the recording and registers the artifact", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: fileId,
            object_key: objectKey,
            purpose: "recorded_track",
            upload_status: "uploaded",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    await expect(storeRecordingWaveform(userId, fileId, waveform)).resolves.toEqual({
      fileId,
      stored: true,
    });
    expect(mocks.putObjectBytes).toHaveBeenCalledWith(
      `${objectKey}.waveform-v1.json`,
      JSON.stringify(waveform),
      "application/json"
    );
    expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("'waveform_peaks'"), [
      userId,
      "test-bucket",
      `${objectKey}.waveform-v1.json`,
      "application/json",
      expect.any(Number),
    ]);
  });
});
