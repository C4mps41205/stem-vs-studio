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
  sourceFileId: string | null;
  startOffsetMs: number;
};

/** Persisted playback key/transpose preferences for a project. */
export type PlaybackPreferences = {
  originalKey: string | null;
  pitchOffset: number;
};

export type PlaybackPreferencesUpdate = {
  originalKey?: string | null;
  pitchOffset?: number;
};

export type ProjectDetails = ProjectSummary &
  PlaybackPreferences & {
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
    throw new ApiError(
      502,
      "invalid_project_response",
      "The API returned an invalid project record."
    );
  }

  return {
    id: value.id,
    name: value.name,
    status: value.status as ProjectStatus,
    durationMs: value.durationMs,
    sourceFileId: value.sourceFileId,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function parsePlaybackPreferences(value: Record<string, unknown>): PlaybackPreferences {
  const originalKey = value.originalKey;
  const pitchOffset = value.pitchOffset;
  if (!(originalKey === null || typeof originalKey === "string")) {
    throw new ApiError(
      502,
      "invalid_project_response",
      "The API returned an invalid original key."
    );
  }
  if (
    typeof pitchOffset !== "number" ||
    !Number.isInteger(pitchOffset) ||
    pitchOffset < -12 ||
    pitchOffset > 12
  ) {
    throw new ApiError(
      502,
      "invalid_project_response",
      "The API returned an invalid pitch offset."
    );
  }
  return { originalKey, pitchOffset };
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const response = await authenticatedRequest<ProjectListResponse>("/api/projects");
  if (!Array.isArray(response.items)) {
    throw new ApiError(
      502,
      "invalid_project_response",
      "The API returned an invalid project list."
    );
  }
  return response.items.map(parseProjectSummary);
}

export async function getProjectDetails(
  projectId: string,
  signal?: AbortSignal
): Promise<ProjectDetails> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}`,
    { signal }
  );
  if (!isRecord(response) || !Array.isArray(response.tracks)) {
    throw new ApiError(
      502,
      "invalid_project_response",
      "The API returned an invalid project workspace."
    );
  }

  const summary = parseProjectSummary(response);
  const preferences = parsePlaybackPreferences(response);
  const tracks = response.tracks.map((value): ProjectTrack => {
    if (
      !isRecord(value) ||
      typeof value.id !== "string" ||
      typeof value.type !== "string" ||
      !(value.stemKind === null || typeof value.stemKind === "string") ||
      typeof value.name !== "string" ||
      typeof value.displayOrder !== "number" ||
      !(value.sourceFileId === null || typeof value.sourceFileId === "string") ||
      typeof value.startOffsetMs !== "number"
    ) {
      throw new ApiError(
        502,
        "invalid_project_response",
        "The API returned an invalid project track."
      );
    }

    return {
      id: value.id,
      type: value.type,
      stemKind: value.stemKind,
      name: value.name,
      displayOrder: value.displayOrder,
      sourceFileId: value.sourceFileId,
      startOffsetMs: value.startOffsetMs,
    };
  });

  return { ...summary, ...preferences, tracks };
}

/**
 * Persists the project's playback key/transpose preferences. Returns the values
 * the API stored so callers can keep their local baseline in sync.
 */
export async function updatePlaybackPreferences(
  projectId: string,
  update: PlaybackPreferencesUpdate,
  signal?: AbortSignal
): Promise<PlaybackPreferences> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/playback-preferences`,
    { method: "PATCH", body: update, signal }
  );
  if (!isRecord(response)) {
    throw new ApiError(
      502,
      "invalid_project_response",
      "The API returned invalid playback preferences."
    );
  }
  return parsePlaybackPreferences(response);
}

export function filterProjects(
  projects: ProjectSummary[],
  search: string,
  status: ProjectFilter
): ProjectSummary[] {
  const normalizedSearch = search.trim().toLocaleLowerCase();
  return projects
    .filter((project) => {
      const matchesSearch =
        !normalizedSearch || project.name.toLocaleLowerCase().includes(normalizedSearch);
      const matchesStatus = status === "all" || project.status === status;
      return matchesSearch && matchesStatus;
    })
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}

export function createProjectLibrary(
  fetchProjects: () => Promise<ProjectSummary[]> = listProjects
) {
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

/** Export types and service functions. */
export type ExportStatus = "queued" | "running" | "succeeded" | "failed" | "expired" | null;

export type ExportSummary = {
  id: string;
  projectId: string;
  timelineVersionId: string;
  jobId: string;
  fileObjectId: string;
  format: string;
  createdAt: string;
  expiresAt: string | null;
  expired: boolean;
};

export type ExportDownloadUrl = {
  exportId: string;
  fileId: string;
  url: string;
  expiresInSeconds: number;
  expiresAt: string | null;
};

export async function createExportJob(
  projectId: string,
  signal?: AbortSignal
): Promise<{ id: string; projectId: string; userId: string; type: string; status: string }> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/export`,
    { method: "POST", signal }
  );
  if (!isRecord(response) || typeof response.id !== "string") {
    throw new ApiError(502, "invalid_export_response", "The API returned an invalid export job.");
  }
  return {
    id: response.id as string,
    projectId: response.projectId as string,
    userId: response.userId as string,
    type: response.type as string,
    status: response.status as string,
  };
}

export async function getLatestExport(
  projectId: string,
  signal?: AbortSignal
): Promise<ExportSummary | null> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/exports/latest`,
    { signal }
  );
  if (response === null) return null;
  if (!isRecord(response)) {
    throw new ApiError(502, "invalid_export_response", "The API returned an invalid export list.");
  }
  return {
    id: response.id as string,
    projectId: response.projectId as string,
    timelineVersionId: response.timelineVersionId as string,
    jobId: response.jobId as string,
    fileObjectId: response.fileObjectId as string,
    format: response.format as string,
    createdAt: response.createdAt as string,
    expiresAt: response.expiresAt as string | null,
    expired: response.expired as boolean,
  };
}

export async function getExportDownloadUrl(
  exportId: string,
  signal?: AbortSignal
): Promise<ExportDownloadUrl> {
  const response = await authenticatedRequest<unknown>(
    `/api/exports/${encodeURIComponent(exportId)}/url`,
    { signal }
  );
  if (!isRecord(response) || typeof response.url !== "string") {
    throw new ApiError(502, "invalid_export_response", "The API returned an invalid export URL.");
  }
  return {
    exportId: response.exportId as string,
    fileId: response.fileId as string,
    url: response.url as string,
    expiresInSeconds: response.expiresInSeconds as number,
    expiresAt: response.expiresAt as string | null,
  };
}

/** Tempo analysis job service functions. */
export type TempoAnalysisJob = {
  id: string;
  projectId: string;
  type: "analyze_tempo";
  status: "queued" | "running" | "succeeded" | "failed";
  errorMessage: string | null;
};

const tempoAnalysisStatuses: TempoAnalysisJob["status"][] = [
  "queued",
  "running",
  "succeeded",
  "failed",
];

function parseTempoAnalysisJob(value: unknown): TempoAnalysisJob {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.projectId !== "string" ||
    value.type !== "analyze_tempo" ||
    !tempoAnalysisStatuses.includes(value.status as TempoAnalysisJob["status"]) ||
    !(value.errorMessage === null || typeof value.errorMessage === "string")
  ) {
    throw new ApiError(
      502,
      "invalid_tempo_response",
      "The API returned an invalid tempo analysis job."
    );
  }
  return {
    id: value.id,
    projectId: value.projectId,
    type: "analyze_tempo",
    status: value.status as TempoAnalysisJob["status"],
    errorMessage: value.errorMessage,
  };
}

export async function createTempoAnalysisJob(
  projectId: string,
  signal?: AbortSignal
): Promise<TempoAnalysisJob> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/tempo-analysis`,
    { method: "POST", signal }
  );
  return parseTempoAnalysisJob(response);
}

export async function getTempoAnalysisJob(
  jobId: string,
  signal?: AbortSignal
): Promise<TempoAnalysisJob> {
  const response = await authenticatedRequest<unknown>(`/api/jobs/${encodeURIComponent(jobId)}`, {
    signal,
  });
  return parseTempoAnalysisJob(response);
}
