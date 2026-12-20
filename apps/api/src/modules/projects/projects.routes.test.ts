import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { HttpError } from "../../lib/http.js";

const mocks = vi.hoisted(() => ({
  updatePlaybackPreferences: vi.fn(),
  getTimelineVersion: vi.fn(),
  exportProject: vi.fn(),
}));

vi.mock("../../config.js", () => ({
  loadEnv: () => ({
    JWT_ACCESS_SECRET: "test-access-secret-long-enough",
    JWT_REFRESH_SECRET: "test-refresh-secret-long-enough",
  }),
}));

vi.mock("./projects.service.js", () => ({
  createUpload: vi.fn(),
  completeUpload: vi.fn(),
  createProject: vi.fn(),
  listProjects: vi.fn(),
  getProject: vi.fn(),
  setTimelineVersion: vi.fn(),
  getTimelineVersion: mocks.getTimelineVersion,
  exportProject: mocks.exportProject,
  getFileDownloadUrl: vi.fn(),
  getFileWaveform: vi.fn(),
  updatePlaybackPreferences: mocks.updatePlaybackPreferences,
}));

vi.mock("./jobs.service.js", () => ({
  getProjectJobs: vi.fn(),
  createSeparationJob: vi.fn(),
  getJob: vi.fn(),
}));

import { projectsRouter } from "./projects.routes.js";

const userId = "00000000-0000-0000-0000-000000000001";
const projectId = "00000000-0000-0000-0000-000000000004";
const token = jwt.sign(
  { sub: userId, email: "user@example.com", type: "access" },
  "test-access-secret-long-enough"
);

const app = express();
app.use(express.json());
app.use("/api", projectsRouter);

function patchPlaybackPreferences(body: object) {
  return request(app)
    .patch(`/api/projects/${projectId}/playback-preferences`)
    .set("Authorization", `Bearer ${token}`)
    .send(body);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /api/projects/:projectId/playback-preferences", () => {
  it("requires authentication", async () => {
    const res = await request(app)
      .patch(`/api/projects/${projectId}/playback-preferences`)
      .send({ pitchOffset: 2 });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "unauthorized" });
    expect(mocks.updatePlaybackPreferences).not.toHaveBeenCalled();
  });

  it("rejects an offset outside the -12..12 range", async () => {
    const res = await patchPlaybackPreferences({ pitchOffset: 13 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.updatePlaybackPreferences).not.toHaveBeenCalled();
  });

  it("rejects a non-integer offset", async () => {
    const res = await patchPlaybackPreferences({ pitchOffset: 1.5 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.updatePlaybackPreferences).not.toHaveBeenCalled();
  });

  it("rejects an original key longer than 8 characters", async () => {
    const res = await patchPlaybackPreferences({ originalKey: "123456789" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.updatePlaybackPreferences).not.toHaveBeenCalled();
  });

  it("returns the updated playback preferences", async () => {
    mocks.updatePlaybackPreferences.mockResolvedValue({
      originalKey: "A minor",
      pitchOffset: -2,
    });

    const res = await patchPlaybackPreferences({ originalKey: "A minor", pitchOffset: -2 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ originalKey: "A minor", pitchOffset: -2 });
    expect(mocks.updatePlaybackPreferences).toHaveBeenCalledWith(userId, projectId, {
      originalKey: "A minor",
      pitchOffset: -2,
    });
  });

  it("returns project_not_found for a project owned by another user", async () => {
    mocks.updatePlaybackPreferences.mockRejectedValue(
      new HttpError(404, "project_not_found", "Project not found.")
    );

    const res = await patchPlaybackPreferences({ pitchOffset: 1 });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "project_not_found", message: "Project not found." });
  });
});

describe("timeline and export stubs", () => {
  it("returns 501 for GET /api/projects/:projectId/timeline", async () => {
    mocks.getTimelineVersion.mockRejectedValue(
      new HttpError(501, "not_implemented", "Timeline version retrieval is not implemented yet.")
    );

    const res = await request(app)
      .get(`/api/projects/${projectId}/timeline`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(501);
    expect(res.body).toEqual({
      error: "not_implemented",
      message: "Timeline version retrieval is not implemented yet.",
    });
  });

  it("returns 501 for POST /api/projects/:projectId/export", async () => {
    mocks.exportProject.mockRejectedValue(
      new HttpError(501, "not_implemented", "Project export is not implemented yet.")
    );

    const res = await request(app)
      .post(`/api/projects/${projectId}/export`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(501);
    expect(res.body).toEqual({
      error: "not_implemented",
      message: "Project export is not implemented yet.",
    });
  });
});
