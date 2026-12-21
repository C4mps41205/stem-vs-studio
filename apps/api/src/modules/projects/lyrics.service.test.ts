import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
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

import { getLyrics, upsertLyrics } from "./lyrics.service.js";

const userId = "00000000-0000-0000-0000-000000000001";
const otherUserId = "00000000-0000-0000-0000-000000000002";
const projectId = "00000000-0000-0000-0000-000000000003";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("project lyrics", () => {
  it("requires the project to belong to the authenticated user", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(getLyrics(otherUserId, projectId)).rejects.toMatchObject({
      status: 404,
      code: "project_not_found",
    });
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("id=$1 AND user_id=$2"), [
      projectId,
      otherUserId,
    ]);
  });

  it("returns empty defaults when no lyrics exist", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: projectId }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(getLyrics(userId, projectId)).resolves.toEqual({
      content: "",
      language: null,
      source: "manual",
      segments: [],
      sourceFileId: null,
      vocalsFileId: null,
      separationModel: null,
      analysisModel: null,
    });
    expect(mocks.query).toHaveBeenLastCalledWith(expect.stringContaining("FROM project_lyrics"), [
      projectId,
    ]);
  });

  it("returns stored lyrics and segments", async () => {
    const segments = [{ startMs: 0, endMs: 1000, text: "hello" }];
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [{ content: "hello", language: "en", source: "ai", segments_json: segments }],
    });

    await expect(getLyrics(userId, projectId)).resolves.toEqual({
      content: "hello",
      language: "en",
      source: "ai",
      segments,
      sourceFileId: null,
      vocalsFileId: null,
      separationModel: null,
      analysisModel: null,
    });
  });

  it("creates lyrics on first write and forces the manual source", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [{ content: "new lyrics", language: null, source: "manual", segments_json: null }],
    });

    await expect(upsertLyrics(userId, projectId, { content: "new lyrics" })).resolves.toEqual({
      content: "new lyrics",
      language: null,
      source: "manual",
      segments: [],
      sourceFileId: null,
      vocalsFileId: null,
      separationModel: null,
      analysisModel: null,
    });

    const [sql, params] = mocks.query.mock.calls[1];
    expect(sql).toContain("ON CONFLICT (project_id) DO UPDATE");
    expect(sql).toContain("source='manual'");
    expect(params).toEqual([projectId, "new lyrics", null, null]);
  });

  it("updates existing lyrics through the same upsert", async () => {
    const segments = [{ startMs: 0, text: "la" }];
    mocks.query.mockResolvedValueOnce({ rows: [{ id: projectId }] }).mockResolvedValueOnce({
      rows: [{ content: "la", language: "fr", source: "manual", segments_json: segments }],
    });

    await expect(
      upsertLyrics(userId, projectId, { content: "la", language: "fr", segments })
    ).resolves.toEqual({
      content: "la",
      language: "fr",
      source: "manual",
      segments,
      sourceFileId: null,
      vocalsFileId: null,
      separationModel: null,
      analysisModel: null,
    });

    const [, params] = mocks.query.mock.calls[1];
    expect(params).toEqual([projectId, "la", "fr", JSON.stringify(segments)]);
  });

  it("does not write lyrics for a project owned by another user", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(upsertLyrics(otherUserId, projectId, { content: "x" })).rejects.toMatchObject({
      status: 404,
      code: "project_not_found",
    });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
});
