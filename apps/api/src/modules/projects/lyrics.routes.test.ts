import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  verifyAccessToken: vi.fn(),
  enqueueTranscription: vi.fn(),
  enqueueSeparation: vi.fn()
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
    S3_SECRET_ACCESS_KEY: "test"
  })
}));

vi.mock("../../lib/s3.js", () => ({
  createDownloadUrl: vi.fn(),
  createUploadUrl: vi.fn(),
  getObjectBytes: vi.fn(),
  objectExists: vi.fn(),
  ObjectSizeLimitError: class ObjectSizeLimitError extends Error {}
}));

vi.mock("../../lib/queue.js", () => ({
  enqueueSeparation: mocks.enqueueSeparation,
  enqueueTranscription: mocks.enqueueTranscription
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
const otherUserId = "00000000-0000-0000-0000-000000000002";
const projectId = "00000000-0000-0000-0000-000000000003";
const lyricsPath = `/api/projects/${projectId}/lyrics`;

function authenticateAs(id: string): void {
  mocks.verifyAccessToken.mockReturnValue({ sub: id, email: "user@example.com", type: "access" });
}

beforeEach(() => {
  vi.clearAllMocks();
  authenticateAs(userId);
});

describe("project lyrics routes", () => {
  it("requires a bearer token", async () => {
    const response = await request(app).get(lyricsPath);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("rejects an invalid access token", async () => {
    mocks.verifyAccessToken.mockImplementation(() => {
      throw new Error("invalid token");
    });

    const response = await request(app)
      .get(lyricsPath)
      .set("Authorization", "Bearer invalid");

    expect(response.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("returns lyrics defaults for an owned project", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .get(lyricsPath)
      .set("Authorization", "Bearer access-token");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ content: "", language: null, source: "manual", segments: [] });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("id=$1 AND user_id=$2"),
      [projectId, userId]
    );
  });

  it("returns 404 for a project owned by another user", async () => {
    authenticateAs(otherUserId);
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .get(lyricsPath)
      .set("Authorization", "Bearer access-token");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "project_not_found", message: "Project not found." });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed project id", async () => {
    const response = await request(app)
      .get("/api/projects/not-a-uuid/lyrics")
      .set("Authorization", "Bearer access-token");

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("rejects an invalid lyrics payload", async () => {
    const response = await request(app)
      .put(lyricsPath)
      .set("Authorization", "Bearer access-token")
      .send({ content: "x".repeat(50001) });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("upserts lyrics for an owned project", async () => {
    const segments = [{ startMs: 0, endMs: 500, text: "hi" }];
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({
        rows: [{ content: "hi", language: "en", source: "manual", segments_json: segments }]
      });

    const response = await request(app)
      .put(lyricsPath)
      .set("Authorization", "Bearer access-token")
      .send({ content: "hi", language: "en", segments });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ content: "hi", language: "en", source: "manual", segments });
  });

  it("does not upsert lyrics for a project owned by another user", async () => {
    authenticateAs(otherUserId);
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .put(lyricsPath)
      .set("Authorization", "Bearer access-token")
      .send({ content: "hi" });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "project_not_found", message: "Project not found." });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
});

describe("lyrics transcription route", () => {
  const transcribePath = `/api/projects/${projectId}/lyrics/transcribe`;
  const sourceObjectKey = `users/${userId}/uploads/source.wav`;
  const vocalsObjectKey = `users/${userId}/projects/${projectId}/stems/job-id/vocals.wav`;

  function jobRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "00000000-0000-0000-0000-000000000010",
      user_id: userId,
      project_id: projectId,
      timeline_version_id: null,
      type: "transcribe_lyrics",
      status: "queued",
      idempotency_key: `transcribe_lyrics:${projectId}`,
      input_json: { sourceObjectKey, vocalsObjectKey },
      output_json: {},
      error_code: null,
      error_message: null,
      attempts: 0,
      started_at: null,
      finished_at: null,
      created_at: new Date("2026-01-01T00:00:00Z"),
      updated_at: new Date("2026-01-01T00:00:00Z"),
      ...overrides
    };
  }

  function mockOwnedProjectWithVocals(vocalsKey: string | null) {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId, source_file_id: "file-1" }] })
      .mockResolvedValueOnce({
        rows: [{ id: "file-1", object_key: sourceObjectKey, upload_status: "uploaded" }]
      })
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: vocalsKey ? [{ object_key: vocalsKey }] : [] });
  }

  it("requires a bearer token and a valid project id", async () => {
    const unauthorized = await request(app).post(transcribePath);
    expect(unauthorized.status).toBe(401);

    const invalid = await request(app)
      .post("/api/projects/not-a-uuid/lyrics/transcribe")
      .set("Authorization", "Bearer access-token");
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe("validation_error");
  });

  it("returns 404 for a project owned by another user", async () => {
    authenticateAs(otherUserId);
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .post(transcribePath)
      .set("Authorization", "Bearer access-token");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "project_not_found", message: "Project not found." });
    expect(mocks.enqueueTranscription).not.toHaveBeenCalled();
  });

  it("enqueues a transcription job with the source and vocals stem", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId, source_file_id: "file-1" }] })
      .mockResolvedValueOnce({
        rows: [{ id: "file-1", object_key: sourceObjectKey, upload_status: "uploaded" }]
      })
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [{ object_key: vocalsObjectKey }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [jobRow()] });

    const response = await request(app)
      .post(transcribePath)
      .set("Authorization", "Bearer access-token");

    expect(response.status).toBe(202);
    expect(response.body.type).toBe("transcribe_lyrics");
    expect(response.body.status).toBe("queued");
    expect(mocks.enqueueTranscription).toHaveBeenCalledWith(
      expect.objectContaining({ projectId, userId, sourceObjectKey, vocalsObjectKey })
    );
    const insert = mocks.query.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO jobs"));
    expect(insert?.[1]).toEqual(
      expect.arrayContaining([userId, projectId, "transcribe_lyrics", `transcribe_lyrics:${projectId}`])
    );
  });

  it("rejects a second active job for the same user", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId, source_file_id: "file-1" }] })
      .mockResolvedValueOnce({
        rows: [{ id: "file-1", object_key: sourceObjectKey, upload_status: "uploaded" }]
      })
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "active-job" }] });

    const response = await request(app)
      .post(transcribePath)
      .set("Authorization", "Bearer access-token");

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: "active_job_exists",
      message: "User already has a queued or running job."
    });
    expect(mocks.enqueueTranscription).not.toHaveBeenCalled();
  });

  it.each(["succeeded", "failed"] as const)(
    "creates and enqueues a new job after the previous transcription %s",
    async (status) => {
      const previous = jobRow({ id: "previous-job", status });
      const next = jobRow({
        id: "new-job",
        idempotency_key: `transcribe_lyrics:${projectId}:2`
      });

      mockOwnedProjectWithVocals(vocalsObjectKey);
      mocks.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [previous] })
        .mockResolvedValueOnce({ rows: [{ count: 1 }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [next] });

      const response = await request(app)
        .post(transcribePath)
        .set("Authorization", "Bearer access-token");

      expect(response.status).toBe(202);
      expect(response.body.id).toBe("new-job");
      expect(response.body.status).toBe("queued");
      expect(mocks.enqueueTranscription).toHaveBeenCalledTimes(1);
      const insert = mocks.query.mock.calls.find(([sql]) =>
        String(sql).includes("INSERT INTO jobs")
      );
      expect(insert?.[1]).toEqual(
        expect.arrayContaining([
          userId,
          projectId,
          "transcribe_lyrics",
          `transcribe_lyrics:${projectId}:2`
        ])
      );
    }
  );

  it.each(["queued", "running"] as const)(
    "returns 409 while the transcription job is %s",
    async (status) => {
      mockOwnedProjectWithVocals(vocalsObjectKey);
      mocks.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [jobRow({ status })] });

      const response = await request(app)
        .post(transcribePath)
        .set("Authorization", "Bearer access-token");

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        error: "active_job_exists",
        message: "User already has a queued or running job."
      });
      expect(mocks.enqueueTranscription).not.toHaveBeenCalled();
      expect(
        mocks.query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO jobs"))
      ).toBe(false);
    }
  );

  it("creates a new job with a new vocals stem after the previous transcription succeeded", async () => {
    const newVocalsObjectKey = `users/${userId}/projects/${projectId}/stems/new-job/vocals.wav`;
    const previous = jobRow({ id: "previous-job", status: "succeeded" });
    const next = jobRow({
      id: "new-job",
      idempotency_key: `transcribe_lyrics:${projectId}:2`,
      input_json: { sourceObjectKey, vocalsObjectKey: newVocalsObjectKey }
    });

    mockOwnedProjectWithVocals(newVocalsObjectKey);
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [previous] })
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [next] });

    const response = await request(app)
      .post(transcribePath)
      .set("Authorization", "Bearer access-token");

    expect(response.status).toBe(202);
    expect(response.body.id).toBe("new-job");
    expect(mocks.enqueueTranscription).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId,
        userId,
        sourceObjectKey,
        vocalsObjectKey: newVocalsObjectKey
      })
    );
  });
});

describe("separation job route", () => {
  const separationPath = `/api/projects/${projectId}/separation-jobs`;
  const sourceObjectKey = `users/${userId}/uploads/source.wav`;

  it("reuses a succeeded separation job without enqueueing another", async () => {
    const existingJob = {
      id: "00000000-0000-0000-0000-000000000020",
      user_id: userId,
      project_id: projectId,
      timeline_version_id: null,
      type: "separate",
      status: "succeeded",
      idempotency_key: `separate:${projectId}:2stems`,
      input_json: { model: "2stems", sourceObjectKey },
      output_json: {},
      error_code: null,
      error_message: null,
      attempts: 1,
      started_at: new Date("2026-01-01T00:00:00Z"),
      finished_at: new Date("2026-01-01T00:01:00Z"),
      created_at: new Date("2026-01-01T00:00:00Z"),
      updated_at: new Date("2026-01-01T00:01:00Z")
    };

    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: projectId,
            name: "Song",
            status: "ready",
            duration_ms: 1000,
            source_file_id: "file-1",
            current_timeline_version_id: null,
            created_at: new Date("2026-01-01T00:00:00Z"),
            updated_at: new Date("2026-01-01T00:00:00Z")
          }
        ]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: projectId, source_file_id: "file-1" }] })
      .mockResolvedValueOnce({
        rows: [{ id: "file-1", object_key: sourceObjectKey, upload_status: "uploaded" }]
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [existingJob] });

    const response = await request(app)
      .post(separationPath)
      .set("Authorization", "Bearer access-token")
      .send({ model: "2stems" });

    expect(response.status).toBe(201);
    expect(response.body.id).toBe(existingJob.id);
    expect(response.body.status).toBe("succeeded");
    expect(mocks.enqueueSeparation).not.toHaveBeenCalled();
    expect(
      mocks.query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO jobs"))
    ).toBe(false);
  });
});
