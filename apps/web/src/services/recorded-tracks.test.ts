import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticatedRequest: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("./auth", () => ({ authenticatedRequest: mocks.authenticatedRequest }));

import { ApiError } from "./api";
import { encodeWav } from "./recording";
import {
  completeRecordedTrack,
  computeWaveformPeaks,
  deleteRecordedTrack,
  initiateRecordedUpload,
  padWavWithSilence,
  saveRecording,
  updateRecordedTrack,
  uploadRecordingBlob,
  uploadRecordingWaveform,
} from "./recorded-tracks";

const upload = {
  fileId: "00000000-0000-0000-0000-000000000010",
  objectKey: "users/u/projects/p/recordings/take.wav",
  uploadUrl: "http://storage/upload",
  method: "PUT",
  headers: { "Content-Type": "audio/wav" },
  expiresInSeconds: 900,
};

const track = {
  id: "00000000-0000-0000-0000-000000000011",
  type: "recorded",
  name: "Recording",
  sourceFileId: upload.fileId,
  startOffsetMs: 4200,
};

const projectId = "00000000-0000-0000-0000-000000000001";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
});

describe("recorded tracks client", () => {
  it("initiates an upload on the project route", async () => {
    mocks.authenticatedRequest.mockResolvedValueOnce(upload);

    await expect(initiateRecordedUpload(projectId, { sizeBytes: 128 })).resolves.toEqual(upload);
    expect(mocks.authenticatedRequest).toHaveBeenCalledWith(
      `/api/projects/${projectId}/recorded-tracks/uploads`,
      { method: "POST", body: { contentType: "audio/wav", sizeBytes: 128 }, signal: undefined }
    );
  });

  it("rejects an invalid upload response", async () => {
    mocks.authenticatedRequest.mockResolvedValueOnce({ fileId: 1 });

    await expect(initiateRecordedUpload(projectId, { sizeBytes: 128 })).rejects.toMatchObject({
      code: "invalid_recording_response",
    });
  });

  it("puts the blob on the presigned url", async () => {
    mocks.fetch.mockResolvedValueOnce({ ok: true });
    const blob = new Blob(["take"], { type: "audio/wav" });

    await uploadRecordingBlob(upload, blob);

    expect(mocks.fetch).toHaveBeenCalledWith(upload.uploadUrl, {
      method: "PUT",
      headers: upload.headers,
      body: blob,
      signal: undefined,
    });
  });

  it("maps storage failures", async () => {
    mocks.fetch.mockResolvedValueOnce({ ok: false, status: 403 });

    await expect(uploadRecordingBlob(upload, new Blob(["x"]))).rejects.toMatchObject({
      status: 403,
      code: "upload_failed",
    });
  });

  it("completes, updates and deletes through the authenticated API", async () => {
    mocks.authenticatedRequest
      .mockResolvedValueOnce(track)
      .mockResolvedValueOnce({ ...track, name: "Lead" })
      .mockResolvedValueOnce(undefined);

    await expect(
      completeRecordedTrack(projectId, upload.fileId, { name: "Lead", startOffsetMs: 10 })
    ).resolves.toEqual(track);
    await expect(updateRecordedTrack(track.id, { name: "Lead" })).resolves.toMatchObject({
      name: "Lead",
    });
    await expect(deleteRecordedTrack(track.id)).resolves.toBeUndefined();

    expect(mocks.authenticatedRequest).toHaveBeenNthCalledWith(
      1,
      `/api/projects/${projectId}/recorded-tracks/${upload.fileId}/complete`,
      { method: "POST", body: { name: "Lead", startOffsetMs: 10 }, signal: undefined }
    );
    expect(mocks.authenticatedRequest).toHaveBeenNthCalledWith(2, `/api/tracks/${track.id}`, {
      method: "PATCH",
      body: { name: "Lead" },
      signal: undefined,
    });
    expect(mocks.authenticatedRequest).toHaveBeenNthCalledWith(3, `/api/tracks/${track.id}`, {
      method: "DELETE",
      signal: undefined,
    });
  });

  it("saves a take in order: initiate, upload, complete, waveform", async () => {
    mocks.authenticatedRequest
      .mockResolvedValueOnce(upload)
      .mockResolvedValueOnce(track)
      .mockResolvedValueOnce(undefined);
    mocks.fetch.mockResolvedValueOnce({ ok: true });
    const blob = encodeWav([new Float32Array([0, 0.5, -0.5])], 8000);

    await expect(saveRecording(projectId, { blob, startOffsetMs: 4200 })).resolves.toEqual(track);

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    // The take is padded up to the playhead offset before it is uploaded.
    const sent = mocks.fetch.mock.calls[0][1].body as Blob;
    expect(sent.size).toBeGreaterThan(blob.size);
    expect(mocks.authenticatedRequest.mock.calls.map(([path]) => path)).toEqual([
      `/api/projects/${projectId}/recorded-tracks/uploads`,
      `/api/projects/${projectId}/recorded-tracks/${upload.fileId}/complete`,
      `/api/files/${upload.fileId}/waveform`,
    ]);
  });

  it("keeps the take when the waveform upload fails", async () => {
    mocks.authenticatedRequest
      .mockResolvedValueOnce(upload)
      .mockResolvedValueOnce(track)
      .mockRejectedValueOnce(new ApiError(500, "internal_error", "boom"));
    mocks.fetch.mockResolvedValueOnce({ ok: true });

    await expect(
      saveRecording(projectId, {
        blob: encodeWav([new Float32Array([0.1])], 8000),
        startOffsetMs: 0,
      })
    ).resolves.toEqual(track);
  });

  it("uploads the waveform payload", async () => {
    mocks.authenticatedRequest.mockResolvedValueOnce(undefined);

    await uploadRecordingWaveform(upload.fileId, {
      version: 1,
      algorithm: "ffmpeg-mono-peak-v1",
      normalization: "global_peak",
      durationMs: 10,
      peaks: [1],
    });

    expect(mocks.authenticatedRequest).toHaveBeenCalledWith(
      `/api/files/${upload.fileId}/waveform`,
      {
        method: "POST",
        body: expect.objectContaining({ durationMs: 10, peaks: [1] }),
        signal: undefined,
      }
    );
  });
});

describe("padWavWithSilence", () => {
  it("prepends silence so the take aligns with the playhead", async () => {
    const wav = await encodeWav([new Float32Array(8).fill(1)], 8000).arrayBuffer();

    const padded = await padWavWithSilence(wav, 1).arrayBuffer();

    const view = new DataView(padded);
    expect(view.getUint32(40, true)).toBe((8 + 8) * 2);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(44 + 8 * 2, true)).toBeGreaterThan(32000);
  });

  it("returns the original bytes without an offset", async () => {
    const wav = await encodeWav([new Float32Array([0.5])], 8000).arrayBuffer();

    const padded = await padWavWithSilence(wav, 0).arrayBuffer();

    expect(new Uint8Array(padded)).toEqual(new Uint8Array(wav));
  });
});

describe("computeWaveformPeaks", () => {
  it("normalizes peaks and keeps the duration from the WAV", async () => {
    const samples = new Float32Array(8000);
    samples.fill(0.5, 0, 4000);
    const buffer = await encodeWav([samples], 8000).arrayBuffer();

    const peaks = computeWaveformPeaks(buffer, 2);

    expect(peaks).toMatchObject({
      version: 1,
      algorithm: "ffmpeg-mono-peak-v1",
      normalization: "global_peak",
      durationMs: 1000,
    });
    expect(peaks.peaks).toHaveLength(2);
    expect(peaks.peaks[0]).toBeCloseTo(1, 6);
    expect(peaks.peaks[1]).toBe(0);
  });

  it("keeps the bucket count bounded", async () => {
    const buffer = await encodeWav([new Float32Array(100).fill(0.2)], 8000).arrayBuffer();

    expect(computeWaveformPeaks(buffer, 5000).peaks.length).toBeLessThanOrEqual(2048);
  });

  it("rejects invalid WAV data", () => {
    expect(() => computeWaveformPeaks(new ArrayBuffer(10))).toThrow(ApiError);
  });
});
