import { ApiError } from "./api";
import { authenticatedRequest } from "./auth";

export type TimelineSource = "manual" | "auto" | "hybrid";
export type BpmMode = "fixed" | "auto_map";
export type ClickTimbre = "click" | "beep" | "wood";
export type ClickSubdivision = "1" | "2" | "4";

export type ClickSettings = {
  timbre: ClickTimbre;
  subdivision: ClickSubdivision;
  accent: boolean;
  countInBars: number;
};

export type TempoMapEntry = {
  positionMs: number;
  bpm: number;
  timeSignatureNum?: number;
  timeSignatureDen?: number;
};

export type TimelineMarker = {
  id: string;
  label: string;
  positionMs: number;
  bar: number | null;
  beat: number | null;
  color: string | null;
  sortOrder: number;
};

export type GuideCue = {
  id: string;
  trackId: string;
  cueAssetId: string;
  startMs: number;
  gainDb: number;
};

export type TimelineVersion = {
  id: string;
  projectId: string;
  versionNumber: number;
  source: TimelineSource;
  bpmMode: BpmMode;
  bpm: number | null;
  beatOffsetMs: number;
  timeSignatureNum: number;
  timeSignatureDen: number;
  tempoMap: TempoMapEntry[];
  clickSettings: ClickSettings;
  createdAt: string;
  markers: TimelineMarker[];
  guideCues: GuideCue[];
};

export type TimelineVersionSummary = Omit<TimelineVersion, "markers" | "guideCues">;

export type TimelineMarkerInput = {
  label: string;
  positionMs: number;
  bar?: number | null;
  beat?: number | null;
  color?: string | null;
  sortOrder?: number;
};

export type GuideCueInput = {
  trackId: string;
  cueAssetId: string;
  startMs: number;
  gainDb?: number;
};

export type TimelineVersionInput = {
  source?: TimelineSource;
  bpmMode?: BpmMode;
  bpm?: number | null;
  beatOffsetMs?: number;
  timeSignatureNum?: number;
  timeSignatureDen?: number;
  tempoMap?: TempoMapEntry[];
  clickSettings?: Partial<ClickSettings>;
  markers?: TimelineMarkerInput[];
  guideCues?: GuideCueInput[];
};

export const defaultClickSettings: ClickSettings = {
  timbre: "click",
  subdivision: "1",
  accent: true,
  countInBars: 1,
};

const timelineSources: TimelineSource[] = ["manual", "auto", "hybrid"];
const bpmModes: BpmMode[] = ["fixed", "auto_map"];
const clickTimbres: ClickTimbre[] = ["click", "beep", "wood"];
const clickSubdivisions: ClickSubdivision[] = ["1", "2", "4"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function invalidResponse(detail: string): ApiError {
  return new ApiError(502, "invalid_timeline_response", `The API returned ${detail}.`);
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isDateString(value: unknown): value is string {
  return (
    typeof value === "string" && ISO_DATE_TIME.test(value) && Number.isFinite(Date.parse(value))
  );
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function parseClickSettings(value: unknown): ClickSettings {
  // Legacy versions stored `{}` before click settings existed: fall back to defaults.
  if (value === undefined || value === null) return { ...defaultClickSettings };
  if (!isRecord(value)) throw invalidResponse("invalid click settings");
  const { timbre, subdivision, accent, countInBars } = value;
  if (timbre !== undefined && !clickTimbres.includes(timbre as ClickTimbre)) {
    throw invalidResponse("invalid click timbre");
  }
  if (subdivision !== undefined && !clickSubdivisions.includes(subdivision as ClickSubdivision)) {
    throw invalidResponse("invalid click subdivision");
  }
  if (accent !== undefined && typeof accent !== "boolean") {
    throw invalidResponse("invalid click accent");
  }
  if (countInBars !== undefined && (!isInt(countInBars) || countInBars < 0 || countInBars > 4)) {
    throw invalidResponse("invalid click count-in");
  }
  return {
    timbre: (timbre as ClickTimbre | undefined) ?? defaultClickSettings.timbre,
    subdivision: (subdivision as ClickSubdivision | undefined) ?? defaultClickSettings.subdivision,
    accent: (accent as boolean | undefined) ?? defaultClickSettings.accent,
    countInBars: (countInBars as number | undefined) ?? defaultClickSettings.countInBars,
  };
}

function parseTempoMap(value: unknown): TempoMapEntry[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalidResponse("an invalid tempo map");
  return value.map((entry) => {
    if (
      !isRecord(entry) ||
      !isInt(entry.positionMs) ||
      entry.positionMs < 0 ||
      typeof entry.bpm !== "number" ||
      entry.bpm < 40 ||
      entry.bpm > 240
    ) {
      throw invalidResponse("an invalid tempo map entry");
    }
    return {
      positionMs: entry.positionMs,
      bpm: entry.bpm,
      ...(isInt(entry.timeSignatureNum) ? { timeSignatureNum: entry.timeSignatureNum } : {}),
      ...(isInt(entry.timeSignatureDen) ? { timeSignatureDen: entry.timeSignatureDen } : {}),
    };
  });
}

function parseVersionSummary(value: unknown): TimelineVersionSummary {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.projectId !== "string" ||
    !isInt(value.versionNumber) ||
    value.versionNumber < 1 ||
    !timelineSources.includes(value.source as TimelineSource) ||
    !bpmModes.includes(value.bpmMode as BpmMode) ||
    !(value.bpm === null || typeof value.bpm === "number") ||
    !isInt(value.beatOffsetMs) ||
    !isInt(value.timeSignatureNum) ||
    !isInt(value.timeSignatureDen) ||
    !isDateString(value.createdAt)
  ) {
    throw invalidResponse("an invalid timeline version");
  }
  return {
    id: value.id,
    projectId: value.projectId,
    versionNumber: value.versionNumber,
    source: value.source as TimelineSource,
    bpmMode: value.bpmMode as BpmMode,
    bpm: value.bpm,
    beatOffsetMs: value.beatOffsetMs,
    timeSignatureNum: value.timeSignatureNum,
    timeSignatureDen: value.timeSignatureDen,
    tempoMap: parseTempoMap(value.tempoMap),
    clickSettings: parseClickSettings(value.clickSettings),
    createdAt: value.createdAt,
  };
}

function parseMarker(value: unknown): TimelineMarker {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.label !== "string" ||
    !isInt(value.positionMs) ||
    value.positionMs < 0 ||
    !(value.bar === null || (isInt(value.bar) && value.bar > 0)) ||
    !(value.beat === null || (isInt(value.beat) && value.beat >= 0)) ||
    !(value.color === null || typeof value.color === "string") ||
    !isInt(value.sortOrder) ||
    value.sortOrder < 0
  ) {
    throw invalidResponse("an invalid timeline marker");
  }
  return {
    id: value.id,
    label: value.label,
    positionMs: value.positionMs,
    bar: value.bar,
    beat: value.beat,
    color: value.color,
    sortOrder: value.sortOrder,
  };
}

function parseGuideCue(value: unknown): GuideCue {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.trackId !== "string" ||
    typeof value.cueAssetId !== "string" ||
    !isInt(value.startMs) ||
    value.startMs < 0 ||
    typeof value.gainDb !== "number"
  ) {
    throw invalidResponse("an invalid guide cue");
  }
  return {
    id: value.id,
    trackId: value.trackId,
    cueAssetId: value.cueAssetId,
    startMs: value.startMs,
    gainDb: value.gainDb,
  };
}

export function parseTimelineVersion(value: unknown): TimelineVersion {
  const summary = parseVersionSummary(value);
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.markers) || !Array.isArray(record.guideCues)) {
    throw invalidResponse("an invalid timeline detail");
  }
  return {
    ...summary,
    markers: record.markers.map(parseMarker),
    guideCues: record.guideCues.map(parseGuideCue),
  };
}

export async function getTimeline(
  projectId: string,
  signal?: AbortSignal
): Promise<TimelineVersion> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/timeline`,
    { signal }
  );
  return parseTimelineVersion(response);
}

export async function listTimelineVersions(
  projectId: string,
  limit = 20,
  signal?: AbortSignal
): Promise<TimelineVersionSummary[]> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/timeline/versions?limit=${encodeURIComponent(limit)}`,
    { signal }
  );
  if (!Array.isArray(response)) throw invalidResponse("an invalid timeline version list");
  return response.map(parseVersionSummary);
}

export async function createTimelineVersion(
  projectId: string,
  input: TimelineVersionInput,
  signal?: AbortSignal
): Promise<TimelineVersion> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/timeline`,
    { method: "POST", body: input, signal }
  );
  return parseTimelineVersion(response);
}

export async function setCurrentTimelineVersion(
  projectId: string,
  timelineVersionId: string,
  signal?: AbortSignal
): Promise<TimelineVersion> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/timeline/current`,
    { method: "PUT", body: { timelineVersionId }, signal }
  );
  return parseTimelineVersion(response);
}
