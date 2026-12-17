import { ref } from "vue";
import { ApiError, errorMessage } from "./api";
import { authenticatedRequest } from "./auth";

export type ProjectStatus = "draft" | "processing" | "ready" | "failed";
export type ProjectFilter = "all" | ProjectStatus;

export type ProjectSummary = {
  id: string;
  name: string;
  status: ProjectStatus;
  durationMs: number | null;
  sourceFileId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProjectTrack = {
  id: string;
  type: string;
  stemKind: string | null;
  name: string;
  displayOrder: number;
};

export type ProjectDetails = ProjectSummary & {
  tracks: ProjectTrack[];
};

type ProjectListResponse = {
  items: unknown;
};

const projectStatuses: ProjectStatus[] = ["draft", "processing", "ready", "failed"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function parseProjectSummary(value: unknown): ProjectSummary {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.status !== "string" ||
    !projectStatuses.includes(value.status as ProjectStatus) ||
    !(value.durationMs === null || typeof value.durationMs === "number") ||
    !(value.sourceFileId === null || typeof value.sourceFileId === "string") ||
    !isDateString(value.createdAt) ||
    !isDateString(value.updatedAt)
  ) {
    throw new ApiError(502, "invalid_project_response", "The API returned an invalid project record.");
  }

  return {
    id: value.id,
    name: value.name,
    status: value.status as ProjectStatus,
    durationMs: value.durationMs,
    sourceFileId: value.sourceFileId,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt
  };
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const response = await authenticatedRequest<ProjectListResponse>("/api/projects");
  if (!Array.isArray(response.items)) {
    throw new ApiError(502, "invalid_project_response", "The API returned an invalid project list.");
  }
  return response.items.map(parseProjectSummary);
}

export async function getProjectDetails(projectId: string, signal?: AbortSignal): Promise<ProjectDetails> {
  const response = await authenticatedRequest<unknown>(`/api/projects/${encodeURIComponent(projectId)}`, { signal });
  if (!isRecord(response) || !Array.isArray(response.tracks)) {
    throw new ApiError(502, "invalid_project_response", "The API returned an invalid project workspace.");
  }

  const summary = parseProjectSummary(response);
  const tracks = response.tracks.map((value): ProjectTrack => {
    if (
      !isRecord(value) ||
      typeof value.id !== "string" ||
      typeof value.type !== "string" ||
      !(value.stemKind === null || typeof value.stemKind === "string") ||
      typeof value.name !== "string" ||
      typeof value.displayOrder !== "number"
    ) {
      throw new ApiError(502, "invalid_project_response", "The API returned an invalid project track.");
    }

    return {
      id: value.id,
      type: value.type,
      stemKind: value.stemKind,
      name: value.name,
      displayOrder: value.displayOrder
    };
  });

  return { ...summary, tracks };
}

export function filterProjects(
  projects: ProjectSummary[],
  search: string,
  status: ProjectFilter
): ProjectSummary[] {
  const normalizedSearch = search.trim().toLocaleLowerCase();
  return projects
    .filter((project) => {
      const matchesSearch = !normalizedSearch || project.name.toLocaleLowerCase().includes(normalizedSearch);
      const matchesStatus = status === "all" || project.status === status;
      return matchesSearch && matchesStatus;
    })
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}

export function createProjectLibrary(fetchProjects: () => Promise<ProjectSummary[]> = listProjects) {
  const projects = ref<ProjectSummary[]>([]);
  const status = ref<"idle" | "loading" | "ready" | "error">("idle");
  const error = ref<string | null>(null);

  async function load() {
    status.value = "loading";
    error.value = null;
    try {
      projects.value = await fetchProjects();
      status.value = "ready";
    } catch (caught) {
      status.value = "error";
      error.value = errorMessage(caught, "Unable to load projects.");
    }
  }

  return { projects, status, error, load };
}
