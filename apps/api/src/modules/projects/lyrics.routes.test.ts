import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  verifyAccessToken: vi.fn(),
}));

vi.mock("../../db/pool.js", () => ({
  pool: { query: mocks.query },
}));

vi.mock("../../config.js", () => ({
  loadEnv: () => ({
    DATABASE_URL: "postgres://test",
    S3_REGION: "us-east-1",
    S3_ENDPOINT: "http://localhost:9000",
    S3_FORCE_PATH_STYLE: true,
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
  }),
}));

vi.mock("../../lib/s3.js", () => ({
  createDownloadUrl: vi.fn(),
  createUploadUrl: vi.fn(),
  getObjectBytes: vi.fn(),
  objectExists: vi.fn(),
  ObjectSizeLimitError: class ObjectSizeLimitError extends Error {},
}));

vi.mock("../../lib/queue.js", () => ({
  enqueueSeparation: vi.fn(),
}));

vi.mock("../../lib/tokens.js", () => ({
  verifyAccessToken: mocks.verifyAccessToken,
}));

import express from "express";
import request from "supertest";
import { projectsRouter } from "./projects.routes.js";

const app = express();
app.use(express.json());
app.use("/api", projectsRouter);

const userId = "00000000-0000-0000-0000-000000000001";
const otherUserId = "00000000-0000-0000-0000-000000000002";
const projectId = "00000000-0000-4000-8000-000000000003";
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

    const response = await request(app).get(lyricsPath).set("Authorization", "Bearer invalid");

    expect(response.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("returns lyrics defaults for an owned project", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await request(app).get(lyricsPath).set("Authorization", "Bearer access-token");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      content: "",
      language: null,
      source: "manual",
      segments: [],
      sourceFileId: null,
      vocalsFileId: null,
      separationModel: null,
      analysisModel: null,
    });
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("id=$1 AND user_id=$2"), [
      projectId,
      userId,
    ]);
  });

  it("returns 404 for a project owned by another user", async () => {
    authenticateAs(otherUserId);
    mocks.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).get(lyricsPath).set("Authorization", "Bearer access-token");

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
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [{ content: "hi", language: "en", source: "manual", segments_json: segments }],
    });

    const response = await request(app)
      .put(lyricsPath)
      .set("Authorization", "Bearer access-token")
      .send({ content: "hi", language: "en", segments });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      content: "hi",
      language: "en",
      source: "manual",
      segments,
      sourceFileId: null,
      vocalsFileId: null,
      separationModel: null,
      analysisModel: null,
    });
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
