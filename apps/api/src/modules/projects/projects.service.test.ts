import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../../lib/http.js";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  objectExists: vi.fn(),
  createDownloadUrl: vi.fn(),
  getObjectBytes: vi.fn(),
}));

vi.mock("../../db/pool.js", () => ({
  pool: { query: mocks.query },
}));

vi.mock("../../config.js", () => ({
  loadEnv: () => ({
    DATABASE_URL: "postgres://test",
    REDIS_URL: "redis://test",
    JWT_ACCESS_SECRET: "test-access-secret-long-enough",
    JWT_REFRESH_SECRET: "test-refresh-secret-long-enough",
    TOTP_ENCRYPTION_SECRET: "test-totp-encryption-secret-long-enough",
    S3_BUCKET: "stem-vs-studio",
    FILE_URL_TTL_SECONDS: 600,
  }),
}));

vi.mock("../../lib/s3.js", () => ({
  createDownloadUrl: mocks.createDownloadUrl,
  createUploadUrl: vi.fn(),
  getObjectBytes: mocks.getObjectBytes,
  ObjectSizeLimitError: class ObjectSizeLimitError extends Error {},
  objectExists: mocks.objectExists,
}));

import {
  exportProject,
  getFileDownloadUrl,
  getFileWaveform,
  getProject,
  getTimelineVersion,
  updatePlaybackPreferences,
} from "./projects.service.js";

const userId = "00000000-0000-0000-0000-000000000001";
const otherUserId = "00000000-0000-0000-0000-000000000002";
const projectId = "00000000-0000-0000-0000-000000000004";
const fileId = "00000000-0000-0000-0000-000000000003";
const projectRow = {
  id: projectId,
  name: "Song",
  status: "draft",
  duration_ms: null,
  source_file_id: null,
  current_timeline_version_id: null,
  original_key: null,
  pitch_offset: 0,
  created_at: new Date("2026-01-01T00:00:00Z"),
  updated_at: new Date("2026-01-01T00:00:00Z"),
};
const objectKey = "users/user-id/uploads/source.wav";
const audioFile = {
  id: fileId,
  object_key: objectKey,
  purpose: "source_audio",
  size_bytes: "100",
  upload_status: "uploaded",
};
const waveformObjectKey = `${objectKey}.waveform-v1.json`;
const waveformArtifact = {
  object_key: waveformObjectKey,
  mime_type: "application/json",
  size_bytes: "117",
  upload_status: "uploaded",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("project playback preferences", () => {
  it("returns the persisted defaults (null key, zero offset) and track offsets in project details", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [projectRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "00000000-0000-0000-0000-000000000009",
            type: "recorded",
            stem_kind: null,
            name: "Recording",
            display_order: 6,
            volume_db: "0",
            pan: "0",
            is_muted: false,
            is_solo: false,
            source_file_id: null,
            start_offset_ms: 4200,
            object_key: null,
          },
        ],
      });

    await expect(getProject(userId, projectId)).resolves.toMatchObject({
      id: projectId,
      originalKey: null,
      pitchOffset: 0,
      tracks: [expect.objectContaining({ type: "recorded", startOffsetMs: 4200 })],
    });
  });

  it("hides another user's project behind project_not_found", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      updatePlaybackPreferences(otherUserId, projectId, { pitchOffset: 2 })
    ).rejects.toMatchObject({
      status: 404,
      code: "project_not_found",
    } satisfies Partial<HttpError>);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("id=$1 AND user_id=$2"), [
      projectId,
      otherUserId,
    ]);
  });

  it("updates and returns the persisted preferences", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [projectRow] })
      .mockResolvedValueOnce({ rows: [{ original_key: "C major", pitch_offset: -3 }] });

    await expect(
      updatePlaybackPreferences(userId, projectId, { originalKey: "C major", pitchOffset: -3 })
    ).resolves.toEqual({ originalKey: "C major", pitchOffset: -3 });
    expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("UPDATE projects"), [
      "C major",
      -3,
      projectId,
      userId,
    ]);
  });

  it("clears the original key and accepts the offset bounds", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ ...projectRow, original_key: "G", pitch_offset: 5 }] })
      .mockResolvedValueOnce({ rows: [{ original_key: null, pitch_offset: 12 }] });

    await expect(
      updatePlaybackPreferences(userId, projectId, { originalKey: null, pitchOffset: 12 })
    ).resolves.toEqual({ originalKey: null, pitchOffset: 12 });
  });

  it("returns current values without writing when no preference is provided", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [projectRow] });

    await expect(updatePlaybackPreferences(userId, projectId, {})).resolves.toEqual({
      originalKey: null,
      pitchOffset: 0,
    });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
});

describe("file playback and waveform access", () => {
  it("uses the authenticated owner when looking up a playback file", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(getFileDownloadUrl(otherUserId, fileId)).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    } satisfies Partial<HttpError>);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("id=$1 AND owner_user_id=$2"),
      [fileId, otherUserId]
    );
    expect(mocks.objectExists).not.toHaveBeenCalled();
    expect(mocks.createDownloadUrl).not.toHaveBeenCalled();
  });

  it("returns short-lived signed URLs and renews them on a later request", async () => {
    mocks.query.mockResolvedValue({ rows: [audioFile] });
    mocks.objectExists.mockResolvedValue(true);
    mocks.createDownloadUrl
      .mockResolvedValueOnce("https://storage.test/expired")
      .mockResolvedValueOnce("https://storage.test/renewed");

    const first = await getFileDownloadUrl(userId, fileId);
    const renewed = await getFileDownloadUrl(userId, fileId);

    expect(first).toEqual({
      fileId,
      objectKey,
      url: "https://storage.test/expired",
      expiresInSeconds: 600,
    });
    expect(renewed).toMatchObject({ url: "https://storage.test/renewed", expiresInSeconds: 600 });
    expect(mocks.objectExists).toHaveBeenCalledTimes(2);
  });

  it("does not return a signed URL for a file missing from storage", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [audioFile] });
    mocks.objectExists.mockResolvedValue(false);

    await expect(getFileDownloadUrl(userId, fileId)).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    });
    expect(mocks.createDownloadUrl).not.toHaveBeenCalled();
  });

  it("hides waveform artifacts when the audio file is not owned by the requester", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(getFileWaveform(otherUserId, fileId)).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    });
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.getObjectBytes).not.toHaveBeenCalled();
  });

  it("returns a graceful not-found response while waveform data is missing", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [audioFile] }).mockResolvedValueOnce({ rows: [] });

    await expect(getFileWaveform(userId, fileId)).rejects.toMatchObject({
      status: 404,
      code: "waveform_not_found",
    });
    expect(mocks.getObjectBytes).not.toHaveBeenCalled();
  });

  it("returns bounded versioned peaks and handles an expired/missing artifact gracefully", async () => {
    const waveform = {
      version: 1,
      algorithm: "ffmpeg-mono-peak-v1",
      durationMs: 180000,
      normalization: "global_peak",
      peaks: [0.25, 1],
    };
    const bytes = new TextEncoder().encode(JSON.stringify(waveform));
    mocks.query.mockResolvedValueOnce({ rows: [audioFile] }).mockResolvedValueOnce({
      rows: [{ ...waveformArtifact, size_bytes: String(bytes.byteLength) }],
    });
    mocks.getObjectBytes.mockResolvedValueOnce(bytes);

    await expect(getFileWaveform(userId, fileId)).resolves.toEqual({ fileId, waveform });
    expect(mocks.getObjectBytes).toHaveBeenCalledWith(waveformObjectKey, 32 * 1024);

    mocks.query
      .mockResolvedValueOnce({ rows: [audioFile] })
      .mockResolvedValueOnce({ rows: [waveformArtifact] });
    mocks.getObjectBytes.mockResolvedValueOnce(null);
    await expect(getFileWaveform(userId, fileId)).rejects.toMatchObject({
      status: 404,
      code: "waveform_not_found",
    });
  });

  it("serves waveform artifacts for recorded tracks", async () => {
    const recordedFile = { ...audioFile, purpose: "recorded_track" };
    const waveform = {
      version: 1,
      algorithm: "ffmpeg-mono-peak-v1",
      durationMs: 1000,
      normalization: "global_peak",
      peaks: [0.5, 1],
    };
    const bytes = new TextEncoder().encode(JSON.stringify(waveform));
    mocks.query.mockResolvedValueOnce({ rows: [recordedFile] }).mockResolvedValueOnce({
      rows: [{ ...waveformArtifact, size_bytes: String(bytes.byteLength) }],
    });
    mocks.getObjectBytes.mockResolvedValueOnce(bytes);

    await expect(getFileWaveform(userId, fileId)).resolves.toEqual({ fileId, waveform });
  });

  it("rejects malformed or non-normalized waveform artifacts", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        algorithm: "ffmpeg-mono-peak-v1",
        durationMs: 180000,
        normalization: "global_peak",
        peaks: [0.2, 0.8],
      })
    );
    mocks.query.mockResolvedValueOnce({ rows: [audioFile] }).mockResolvedValueOnce({
      rows: [{ ...waveformArtifact, size_bytes: String(bytes.byteLength) }],
    });
    mocks.getObjectBytes.mockResolvedValueOnce(bytes);

    await expect(getFileWaveform(userId, fileId)).rejects.toMatchObject({
      status: 502,
      code: "waveform_invalid",
    });
  });
});

describe("timeline and export stubs", () => {
  it("returns 501 for an owned project timeline instead of fabricated data", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [projectRow] });

    await expect(getTimelineVersion(userId, projectId)).rejects.toMatchObject({
      status: 501,
      code: "not_implemented",
    } satisfies Partial<HttpError>);
  });

  it("returns 501 for export instead of a fake URL", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [projectRow] });

    await expect(exportProject(userId, projectId)).rejects.toMatchObject({
      status: 501,
      code: "not_implemented",
    } satisfies Partial<HttpError>);
  });

  it("hides another user's project behind project_not_found for both stubs", async () => {
    mocks.query.mockResolvedValue({ rows: [] });

    await expect(getTimelineVersion(otherUserId, projectId)).rejects.toMatchObject({
      status: 404,
      code: "project_not_found",
    } satisfies Partial<HttpError>);
    await expect(exportProject(otherUserId, projectId)).rejects.toMatchObject({
      status: 404,
      code: "project_not_found",
    } satisfies Partial<HttpError>);
  });
});
