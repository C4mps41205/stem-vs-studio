import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { HttpError } from "../../lib/http.js";

const mocks = vi.hoisted(() => ({
  updatePlaybackPreferences: vi.fn(),
  getTimelineVersion: vi.fn(),
  listTimelineVersions: vi.fn(),
  createTimelineVersion: vi.fn(),
  setCurrentTimelineVersion: vi.fn(),
  createRenderExportJob: vi.fn(),
  createTempoAnalysisJob: vi.fn(),
  createChordAnalysisJob: vi.fn(),
  getChordAnalyses: vi.fn(),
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
  getTimelineVersion: mocks.getTimelineVersion,
  listTimelineVersions: mocks.listTimelineVersions,
  createTimelineVersion: mocks.createTimelineVersion,
  setCurrentTimelineVersion: mocks.setCurrentTimelineVersion,
  getExportDownloadUrl: vi.fn(),
  getLatestExport: vi.fn(),
  getFileDownloadUrl: vi.fn(),
  getFileWaveform: vi.fn(),
  getChordAnalyses: mocks.getChordAnalyses,
  updatePlaybackPreferences: mocks.updatePlaybackPreferences,
}));

vi.mock("./jobs.service.js", () => ({
  getProjectJobs: vi.fn(),
  createSeparationJob: vi.fn(),
  createTempoAnalysisJob: mocks.createTempoAnalysisJob,
  createChordAnalysisJob: mocks.createChordAnalysisJob,
  createRenderExportJob: mocks.createRenderExportJob,
  getJob: vi.fn(),
}));

import { projectsRouter } from "./projects.routes.js";

const userId = "00000000-0000-0000-0000-000000000001";
const projectId = "00000000-0000-0000-0000-000000000004";
const token = jwt.sign(
  { sub: userId, email: "user@example.com", type: "access" },
  // Test-only fixture secret; no real credential.
  // nosemgrep: javascript.jsonwebtoken.security.jwt-hardcode.hardcoded-jwt-secret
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

describe("timeline routes", () => {
  const version = {
    id: "00000000-0000-4000-8000-000000000010",
    versionNumber: 1,
    source: "manual",
    bpmMode: "fixed",
    bpm: 120,
    beatOffsetMs: 0,
    timeSignatureNum: 4,
    timeSignatureDen: 4,
    tempoMap: [],
    clickSettings: {},
    markers: [],
    guideCues: [],
  };

  beforeEach(() => {
    mocks.getTimelineVersion.mockReset();
    mocks.listTimelineVersions.mockReset();
    mocks.createTimelineVersion.mockReset();
    mocks.setCurrentTimelineVersion.mockReset();
    mocks.createRenderExportJob.mockReset();
    mocks.createTempoAnalysisJob.mockReset();
  });

  it("GET /api/projects/:projectId/timeline returns the current version", async () => {
    mocks.getTimelineVersion.mockResolvedValue(version);

    const res = await request(app)
      .get(`/api/projects/${projectId}/timeline`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(version);
    expect(mocks.getTimelineVersion).toHaveBeenCalledWith(userId, projectId);
  });

  it("maps timeline_not_found to 404", async () => {
    mocks.getTimelineVersion.mockRejectedValue(
      new HttpError(404, "timeline_not_found", "This project has no timeline version yet.")
    );

    const res = await request(app)
      .get(`/api/projects/${projectId}/timeline`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("timeline_not_found");
  });

  it("GET /api/projects/:projectId/timeline/versions parses the limit", async () => {
    mocks.listTimelineVersions.mockResolvedValue([version]);

    const res = await request(app)
      .get(`/api/projects/${projectId}/timeline/versions?limit=5`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(mocks.listTimelineVersions).toHaveBeenCalledWith(userId, projectId, 5);
  });

  it("rejects an invalid versions limit", async () => {
    const res = await request(app)
      .get(`/api/projects/${projectId}/timeline/versions?limit=0`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.listTimelineVersions).not.toHaveBeenCalled();
  });

  it("POST /api/projects/:projectId/timeline creates a version", async () => {
    mocks.createTimelineVersion.mockResolvedValue(version);

    const res = await request(app)
      .post(`/api/projects/${projectId}/timeline`)
      .set("Authorization", `Bearer ${token}`)
      .send({ bpm: 100, timeSignatureNum: 3, timeSignatureDen: 4 });

    expect(res.status).toBe(201);
    expect(mocks.createTimelineVersion).toHaveBeenCalledWith(
      userId,
      projectId,
      expect.objectContaining({
        bpm: 100,
        bpmMode: "fixed",
        source: "manual",
        timeSignatureNum: 3,
        timeSignatureDen: 4,
      })
    );
  });

  it("POST /api/projects/:projectId/timeline rejects invalid payloads", async () => {
    const res = await request(app)
      .post(`/api/projects/${projectId}/timeline`)
      .set("Authorization", `Bearer ${token}`)
      .send({ bpm: 500 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.createTimelineVersion).not.toHaveBeenCalled();
  });

  it("PUT /api/projects/:projectId/timeline/current selects an existing version", async () => {
    mocks.setCurrentTimelineVersion.mockResolvedValue(version);

    const res = await request(app)
      .put(`/api/projects/${projectId}/timeline/current`)
      .set("Authorization", `Bearer ${token}`)
      .send({ timelineVersionId: version.id });

    expect(res.status).toBe(200);
    expect(mocks.setCurrentTimelineVersion).toHaveBeenCalledWith(userId, projectId, version.id);
  });

  it("maps timeline_not_found to 404 when switching to an unknown version", async () => {
    mocks.setCurrentTimelineVersion.mockRejectedValue(
      new HttpError(404, "timeline_not_found", "Timeline version not found.")
    );

    const res = await request(app)
      .put(`/api/projects/${projectId}/timeline/current`)
      .set("Authorization", `Bearer ${token}`)
      .send({ timelineVersionId: version.id });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("timeline_not_found");
  });

  it("POST /api/projects/:projectId/tempo-analysis creates an analyze_tempo job", async () => {
    mocks.createTempoAnalysisJob.mockResolvedValue({
      id: "job-1",
      type: "analyze_tempo",
      status: "queued",
    });

    const res = await request(app)
      .post(`/api/projects/${projectId}/tempo-analysis`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(201);
    expect(mocks.createTempoAnalysisJob).toHaveBeenCalledWith(userId, projectId);
  });

  it("POST /api/projects/:projectId/tempo-analysis maps the active-job conflict", async () => {
    mocks.createTempoAnalysisJob.mockRejectedValue(
      new HttpError(409, "active_job_exists", "User already has a queued or running job.")
    );

    const res = await request(app)
      .post(`/api/projects/${projectId}/tempo-analysis`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("active_job_exists");
  });

  it("POST /api/projects/:projectId/chord-analyses creates an analyze_chords job", async () => {
    const fileObjectId = "00000000-0000-4000-8000-000000000099";
    mocks.createChordAnalysisJob.mockResolvedValue({
      id: "job-chords",
      type: "analyze_chords",
      status: "queued",
    });

    const res = await request(app)
      .post(`/api/projects/${projectId}/chord-analyses`)
      .set("Authorization", `Bearer ${token}`)
      .send({ fileObjectId });

    expect(res.status).toBe(201);
    expect(mocks.createChordAnalysisJob).toHaveBeenCalledWith(userId, projectId, fileObjectId);
  });

  it("GET /api/projects/:projectId/chord-analyses lists persisted analyses", async () => {
    const items = [{ fileObjectId: "file-1", chords: [] }];
    mocks.getChordAnalyses.mockResolvedValue(items);

    const res = await request(app)
      .get(`/api/projects/${projectId}/chord-analyses`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items });
    expect(mocks.getChordAnalyses).toHaveBeenCalledWith(userId, projectId);
  });

  it("returns 202 for POST /api/projects/:projectId/export with a render_export job", async () => {
    const job = {
      id: "job-1",
      projectId,
      userId,
      type: "render_export",
      status: "queued",
    };
    mocks.createRenderExportJob.mockResolvedValue(job);

    const res = await request(app)
      .post(`/api/projects/${projectId}/export`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(202);
    expect(res.body).toEqual(job);
    expect(mocks.createRenderExportJob).toHaveBeenCalledWith(userId, projectId);
  });
});
