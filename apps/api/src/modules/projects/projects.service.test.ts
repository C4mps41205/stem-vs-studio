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

import { getFileDownloadUrl, getFileWaveform } from "./projects.service.js";

const userId = "00000000-0000-0000-0000-000000000001";
const otherUserId = "00000000-0000-0000-0000-000000000002";
const fileId = "00000000-0000-0000-0000-000000000003";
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

describe("file playback and waveform access", () => {
  it("uses the authenticated owner when looking up a playback file", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(getFileDownloadUrl(otherUserId, fileId)).rejects.toMatchObject({
      status: 404,
      code: "file_not_found",
    } satisfies Partial<HttpError>);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("id=$1 AND owner_user_id=$2"),
      [fileId, otherUserId],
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
    mocks.query
      .mockResolvedValueOnce({ rows: [audioFile] })
      .mockResolvedValueOnce({ rows: [] });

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
    mocks.query
      .mockResolvedValueOnce({ rows: [audioFile] })
      .mockResolvedValueOnce({ rows: [{ ...waveformArtifact, size_bytes: String(bytes.byteLength) }] });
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

  it("rejects malformed or non-normalized waveform artifacts", async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({
      version: 1,
      algorithm: "ffmpeg-mono-peak-v1",
      durationMs: 180000,
      normalization: "global_peak",
      peaks: [0.2, 0.8],
    }));
    mocks.query
      .mockResolvedValueOnce({ rows: [audioFile] })
      .mockResolvedValueOnce({ rows: [{ ...waveformArtifact, size_bytes: String(bytes.byteLength) }] });
    mocks.getObjectBytes.mockResolvedValueOnce(bytes);

    await expect(getFileWaveform(userId, fileId)).rejects.toMatchObject({
      status: 502,
      code: "waveform_invalid",
    });
  });
});
