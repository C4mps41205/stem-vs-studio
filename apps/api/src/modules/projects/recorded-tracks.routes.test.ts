import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  verifyAccessToken: vi.fn(),
  createUploadUrl: vi.fn(),
  objectExists: vi.fn(),
  putObjectBytes: vi.fn()
}));

vi.mock("../../db/pool.js", () => ({
  pool: { query: mocks.query }
}));

vi.mock("../../config.js", () => ({
  loadEnv: () => ({
    DATABASE_URL: "postgres://test",
    S3_REGION: "us-east-1",
    S3_ENDPOINT: "http://localhost:9000",
    S3_FORCE_PATH_STYLE: true,
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    S3_BUCKET: "test-bucket",
    MAX_RECORDING_BYTES: 104857600,
    UPLOAD_URL_TTL_SECONDS: 900
  })
}));

vi.mock("../../lib/s3.js", () => ({
  createDownloadUrl: vi.fn(),
  createUploadUrl: mocks.createUploadUrl,
  getObjectBytes: vi.fn(),
  objectExists: mocks.objectExists,
  putObjectBytes: mocks.putObjectBytes,
  ObjectSizeLimitError: class ObjectSizeLimitError extends Error {}
}));

vi.mock("../../lib/queue.js", () => ({
  enqueueSeparation: vi.fn()
}));

vi.mock("../../lib/tokens.js", () => ({
  verifyAccessToken: mocks.verifyAccessToken
}));

import express from "express";
import request from "supertest";
import { projectsRouter } from "./projects.routes.js";

const app = express();
app.use(express.json());
app.use("/api", projectsRouter);

const userId = "00000000-0000-0000-0000-000000000001";
const projectId = "00000000-0000-0000-0000-000000000003";
const fileId = "00000000-0000-0000-0000-000000000004";
const trackId = "00000000-0000-0000-0000-000000000005";
const objectKey = `users/${userId}/projects/${projectId}/recordings/take.wav`;
const auth = { Authorization: "Bearer access-token" };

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
    ...overrides
  };
}

const waveform = {
  version: 1,
  algorithm: "ffmpeg-mono-peak-v1",
  normalization: "global_peak",
  durationMs: 1500,
  peaks: [0.1, 1, 0.2]
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAccessToken.mockReturnValue({ sub: userId, email: "user@example.com", type: "access" });
  mocks.createUploadUrl.mockResolvedValue("http://upload-url");
  mocks.objectExists.mockResolvedValue(true);
  mocks.putObjectBytes.mockResolvedValue(undefined);
});

describe("recorded track routes", () => {
  it("requires authentication", async () => {
    const res = await request(app)
      .post(`/api/projects/${projectId}/recorded-tracks/uploads`)
      .send({ contentType: "audio/wav", sizeBytes: 10 });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "unauthorized" });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("rejects an unsupported recording content type", async () => {
    const res = await request(app)
      .post(`/api/projects/${projectId}/recorded-tracks/uploads`)
      .set(auth)
      .send({ contentType: "audio/mpeg", sizeBytes: 10 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("creates a recorded upload for an owned project", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [{ count: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post(`/api/projects/${projectId}/recorded-tracks/uploads`)
      .set(auth)
      .send({ contentType: "audio/webm", sizeBytes: 2048 });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ uploadUrl: "http://upload-url", method: "PUT" });
    expect(res.body.objectKey).toContain(`users/${userId}/projects/${projectId}/recordings/`);
  });

  it("rejects a malformed project id", async () => {
    const res = await request(app)
      .post(`/api/projects/not-a-uuid/recorded-tracks/uploads`)
      .set(auth)
      .send({ contentType: "audio/wav", sizeBytes: 10 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
  });

  it("completes a recorded track", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({
        rows: [{ id: fileId, object_key: objectKey, purpose: "recorded_track", upload_status: "uploaded" }]
      })
      .mockResolvedValueOnce({ rows: [trackRow()] });

    const res = await request(app)
      .post(`/api/projects/${projectId}/recorded-tracks/${fileId}/complete`)
      .set(auth)
      .send({ name: "Guitar take" });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: trackId, type: "recorded", startOffsetMs: 0 });
  });

  it("returns 404 when completing an unknown recording file", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post(`/api/projects/${projectId}/recorded-tracks/${fileId}/complete`)
      .set(auth)
      .send({});

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("file_not_found");
  });

  it("hides another user's recording file behind 404 on complete", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .post(`/api/projects/${projectId}/recorded-tracks/${fileId}/complete`)
      .set(auth)
      .send({});

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("file_not_found");
  });

  it("rejects an empty track update", async () => {
    const res = await request(app).patch(`/api/tracks/${trackId}`).set(auth).send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
  });

  it("updates a recorded track", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: trackId, type: "recorded", source_file_id: fileId }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [trackRow({ name: "Lead guitar" })] });

    const res = await request(app)
      .patch(`/api/tracks/${trackId}`)
      .set(auth)
      .send({ name: "Lead guitar" });

    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Lead guitar");
  });

  it("hides another user's track behind 404 on update", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).patch(`/api/tracks/${trackId}`).set(auth).send({ name: "x" });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("track_not_found");
  });

  it("hides another user's track behind 404 on delete", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).delete(`/api/tracks/${trackId}`).set(auth);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("track_not_found");
  });

  it("deletes a recorded track", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: trackId, type: "recorded", source_file_id: fileId }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app).delete(`/api/tracks/${trackId}`).set(auth);

    expect(res.status).toBe(204);
  });

  it("rejects an invalid waveform payload", async () => {
    const res = await request(app)
      .post(`/api/files/${fileId}/waveform`)
      .set(auth)
      .send({ ...waveform, peaks: [2] });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.putObjectBytes).not.toHaveBeenCalled();
  });

  it("stores a valid waveform", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{ id: fileId, object_key: objectKey, purpose: "recorded_track", upload_status: "uploaded" }]
      })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app).post(`/api/files/${fileId}/waveform`).set(auth).send(waveform);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ fileId, stored: true });
    expect(mocks.putObjectBytes).toHaveBeenCalledWith(
      `${objectKey}.waveform-v1.json`,
      JSON.stringify(waveform),
      "application/json"
    );
  });

  it("hides another user's file behind 404 on waveform upload", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).post(`/api/files/${fileId}/waveform`).set(auth).send(waveform);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("file_not_found");
    expect(mocks.putObjectBytes).not.toHaveBeenCalled();
  });
});
