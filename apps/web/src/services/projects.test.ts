import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProjectLibrary,
  filterProjects,
  type ProjectSummary
} from "./projects";

const projects: ProjectSummary[] = [
  {
    id: "project-1",
    name: "Midnight Session",
    status: "ready",
    durationMs: 180_000,
    sourceFileId: "file-1",
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-12T10:00:00.000Z"
  },
  {
    id: "project-2",
    name: "Acoustic Demo",
    status: "processing",
    durationMs: null,
    sourceFileId: "file-2",
    createdAt: "2026-12-11T10:00:00.000Z",
    updatedAt: "2026-12-13T10:00:00.000Z"
  },
  {
    id: "project-3",
    name: "Failed Mix",
    status: "failed",
    durationMs: null,
    sourceFileId: "file-3",
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z"
  }
];

describe("project library", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("searches case-insensitively and filters by project state", () => {
    expect(filterProjects(projects, "  ACOUSTIC ", "processing").map((project) => project.id)).toEqual(["project-2"]);
    expect(filterProjects(projects, "", "ready").map((project) => project.id)).toEqual(["project-1"]);
  });

  it("sorts recent projects by update time without mutating the API result", () => {
    expect(filterProjects(projects, "", "all").map((project) => project.id)).toEqual([
      "project-3",
      "project-2",
      "project-1"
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
