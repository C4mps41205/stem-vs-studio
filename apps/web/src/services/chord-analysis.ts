import { ApiError } from "./api";
import { authenticatedRequest } from "./auth";

export type ChordEvent = {
  startMs: number;
  endMs: number;
  label: string;
  confidence: number;
};

export type ChordAnalysis = {
  fileObjectId: string;
  stemKind: string | null;
  trackName: string;
  model: string;
  chords: ChordEvent[];
  confidence: number;
  durationMs: number;
  analyzedAt: string;
};

export type ChordAnalysisJob = {
  id: string;
  projectId: string;
  type: "analyze_chords";
  status: "queued" | "running" | "succeeded" | "failed" | "canceled";
  errorMessage: string | null;
};

const MAX_CHORD_EVENTS = 10000;
const JOB_STATUSES: ChordAnalysisJob["status"][] = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "canceled",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseChordEvents(value: unknown): ChordEvent[] {
  if (!Array.isArray(value) || value.length > MAX_CHORD_EVENTS) {
    throw new ApiError(502, "invalid_chord_response", "The API returned an invalid chord list.");
  }
  let previousEnd = 0;
  return value.map((event) => {
    if (
      !isRecord(event) ||
      typeof event.startMs !== "number" ||
      !Number.isInteger(event.startMs) ||
      event.startMs < previousEnd ||
      typeof event.endMs !== "number" ||
      !Number.isInteger(event.endMs) ||
      event.endMs <= event.startMs ||
      typeof event.label !== "string" ||
      event.label.length === 0 ||
      event.label.length > 64 ||
      typeof event.confidence !== "number" ||
      !Number.isFinite(event.confidence) ||
      event.confidence < 0 ||
      event.confidence > 1
    ) {
      throw new ApiError(502, "invalid_chord_response", "The API returned an invalid chord event.");
    }
    previousEnd = event.endMs;
    return {
      startMs: event.startMs,
      endMs: event.endMs,
      label: event.label,
      confidence: event.confidence,
    };
  });
}

function parseChordAnalysis(value: unknown): ChordAnalysis {
  if (
    !isRecord(value) ||
    typeof value.fileObjectId !== "string" ||
    !(value.stemKind === null || typeof value.stemKind === "string") ||
    typeof value.trackName !== "string" ||
    typeof value.model !== "string" ||
    typeof value.confidence !== "number" ||
    !Number.isFinite(value.confidence) ||
    value.confidence < 0 ||
    value.confidence > 1 ||
    typeof value.durationMs !== "number" ||
    !Number.isInteger(value.durationMs) ||
    value.durationMs <= 0 ||
    typeof value.analyzedAt !== "string"
  ) {
    throw new ApiError(
      502,
      "invalid_chord_response",
      "The API returned an invalid chord analysis."
    );
  }
  return {
    fileObjectId: value.fileObjectId,
    stemKind: value.stemKind,
    trackName: value.trackName,
    model: value.model,
    chords: parseChordEvents(value.chords),
    confidence: value.confidence,
    durationMs: value.durationMs,
    analyzedAt: value.analyzedAt,
  };
}

export async function listChordAnalyses(
  projectId: string,
  signal?: AbortSignal
): Promise<ChordAnalysis[]> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/chord-analyses`,
    { signal }
  );
  if (!isRecord(response) || !Array.isArray(response.items)) {
    throw new ApiError(
      502,
      "invalid_chord_response",
      "The API returned an invalid chord analysis list."
    );
  }
  return response.items.map(parseChordAnalysis);
}

export function parseChordAnalysisJob(value: unknown): ChordAnalysisJob {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.projectId !== "string" ||
    value.type !== "analyze_chords" ||
    !JOB_STATUSES.includes(value.status as ChordAnalysisJob["status"]) ||
    !(value.errorMessage === null || typeof value.errorMessage === "string")
  ) {
    throw new ApiError(
      502,
      "invalid_chord_response",
      "The API returned an invalid chord analysis job."
    );
  }
  return {
    id: value.id,
    projectId: value.projectId,
    type: "analyze_chords",
    status: value.status as ChordAnalysisJob["status"],
    errorMessage: value.errorMessage,
  };
}

export async function createChordAnalysisJob(
  projectId: string,
  fileObjectId: string,
  signal?: AbortSignal
): Promise<ChordAnalysisJob> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/chord-analyses`,
    { method: "POST", body: { fileObjectId }, signal }
  );
  return parseChordAnalysisJob(response);
}

export async function getChordAnalysisJob(
  jobId: string,
  signal?: AbortSignal
): Promise<ChordAnalysisJob> {
  const response = await authenticatedRequest<unknown>(`/api/jobs/${encodeURIComponent(jobId)}`, {
    signal,
  });
  return parseChordAnalysisJob(response);
}
