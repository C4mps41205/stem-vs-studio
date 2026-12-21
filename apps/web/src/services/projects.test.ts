import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedRequest } from "./auth";
import {
  createProjectLibrary,
  createTempoAnalysisJob,
  filterProjects,
  getProjectDetails,
  getTempoAnalysisJob,
  updatePlaybackPreferences,
  type ProjectSummary,
} from "./projects";

vi.mock("./auth", () => ({ authenticatedRequest: vi.fn() }));

const requestMock = vi.mocked(authenticatedRequest);

const projects: ProjectSummary[] = [
  {
    id: "project-1",
    name: "Midnight Session",
    status: "ready",
    durationMs: 180_000,
    sourceFileId: "file-1",
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-12T10:00:00.000Z",
  },
  {
    id: "project-2",
    name: "Acoustic Demo",
    status: "processing",
    durationMs: null,
    sourceFileId: "file-2",
    createdAt: "2026-12-11T10:00:00.000Z",
    updatedAt: "2026-12-13T10:00:00.000Z",
  },
  {
    id: "project-3",
    name: "Failed Mix",
    status: "failed",
    durationMs: null,
    sourceFileId: "file-3",
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z",
  },
];

describe("project library", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("searches case-insensitively and filters by project state", () => {
    expect(
      filterProjects(projects, "  ACOUSTIC ", "processing").map((project) => project.id)
    ).toEqual(["project-2"]);
    expect(filterProjects(projects, "", "ready").map((project) => project.id)).toEqual([
      "project-1",
    ]);
  });

  it("sorts recent projects by update time without mutating the API result", () => {
    expect(filterProjects(projects, "", "all").map((project) => project.id)).toEqual([
      "project-3",
      "project-2",
      "project-1",
    ]);
    expect(projects[0]?.id).toBe("project-1");
  });

  it("exposes loading, success, and error states and can retry", async () => {
    const fetchProjects = vi
      .fn<() => Promise<ProjectSummary[]>>()
      .mockRejectedValueOnce(new Error("Service unavailable"))
      .mockResolvedValueOnce(projects);
    const library = createProjectLibrary(fetchProjects);

    const firstLoad = library.load();
    expect(library.status.value).toBe("loading");
    await firstLoad;
    expect(library.status.value).toBe("error");
    expect(library.error.value).toBe("Service unavailable");

    await library.load();
    expect(library.status.value).toBe("ready");
    expect(library.error.value).toBeNull();
    expect(library.projects.value).toEqual(projects);
  });
});

describe("playback preferences", () => {
  const details = {
    id: "project-1",
    name: "Midnight Session",
    status: "ready",
    durationMs: 180_000,
    sourceFileId: "file-1",
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-12T10:00:00.000Z",
    tracks: [],
  };

  beforeEach(() => {
    requestMock.mockReset();
  });

  it("parses the persisted key and pitch offset from project details", async () => {
    requestMock.mockResolvedValueOnce({ ...details, originalKey: "Bb", pitchOffset: -2 });

    const project = await getProjectDetails("project-1");
    expect(project.originalKey).toBe("Bb");
    expect(project.pitchOffset).toBe(-2);
  });

  it("accepts a null original key and rejects an out-of-range pitch offset", async () => {
    requestMock.mockResolvedValueOnce({ ...details, originalKey: null, pitchOffset: 0 });
    await expect(getProjectDetails("project-1")).resolves.toMatchObject({
      originalKey: null,
      pitchOffset: 0,
    });

    requestMock.mockResolvedValueOnce({ ...details, originalKey: "C", pitchOffset: 13 });
    await expect(getProjectDetails("project-1")).rejects.toThrow("invalid pitch offset");
  });

  it("PATCHes playback preferences and returns the stored values", async () => {
    requestMock.mockResolvedValueOnce({ originalKey: "D", pitchOffset: -3 });

    await expect(
      updatePlaybackPreferences("project-1", { originalKey: "D", pitchOffset: -3 })
    ).resolves.toEqual({ originalKey: "D", pitchOffset: -3 });
    expect(requestMock).toHaveBeenCalledWith("/api/projects/project-1/playback-preferences", {
      method: "PATCH",
      body: { originalKey: "D", pitchOffset: -3 },
      signal: undefined,
    });
  });
});

describe("tempo analysis", () => {
  beforeEach(() => {
    requestMock.mockReset();
  });

  it("POSTs a tempo analysis job and parses the response", async () => {
    requestMock.mockResolvedValueOnce({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "queued",
      errorMessage: null,
    });

    await expect(createTempoAnalysisJob("project-1")).resolves.toEqual({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "queued",
      errorMessage: null,
    });
    expect(requestMock).toHaveBeenCalledWith("/api/projects/project-1/tempo-analysis", {
      method: "POST",
      signal: undefined,
    });
  });

  it("GETs a tempo analysis job and parses the response", async () => {
    requestMock.mockResolvedValueOnce({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "succeeded",
      errorMessage: null,
    });

    await expect(getTempoAnalysisJob("tempo-job-1")).resolves.toEqual({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "succeeded",
      errorMessage: null,
    });
    expect(requestMock).toHaveBeenCalledWith("/api/jobs/tempo-job-1", {
      signal: undefined,
    });
  });

  it("rejects malformed tempo analysis responses", async () => {
    requestMock.mockResolvedValueOnce({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "mystery",
      errorMessage: null,
    });

    await expect(getTempoAnalysisJob("tempo-job-1")).rejects.toMatchObject({
      code: "invalid_tempo_response",
    });
  });
});
