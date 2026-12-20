import { ApiError } from "./api";
import { authenticatedRequest } from "./auth";
import type { LogLevel } from "./logger";

export type { LogLevel };

export type LogSource = "api" | "web";

/** Entry shape returned by GET /api/system/logs. */
export type LogEntry = {
  id: string;
  timestamp: string;
  level: LogLevel;
  source: LogSource;
  message: string;
  context?: Record<string, unknown>;
};

export type LogFilters = {
  /** Minimum level: debug < info < warn < error. */
  level?: LogLevel;
  source?: LogSource;
  limit?: number;
  since?: string;
};

const logLevels: LogLevel[] = ["error", "warn", "info", "debug"];
const logSources: LogSource[] = ["api", "web"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === "string" && (logLevels as string[]).includes(value);
}

function isLogSource(value: unknown): value is LogSource {
  return typeof value === "string" && (logSources as string[]).includes(value);
}

/** Serializes filters into the query string expected by the logs endpoint. */
export function buildLogQuery(filters: LogFilters = {}): string {
  const params = new URLSearchParams();
  if (filters.level) params.set("level", filters.level);
  if (filters.source) params.set("source", filters.source);
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.since) params.set("since", filters.since);
  const query = params.toString();
  return query ? `?${query}` : "";
}

function parseLogEntry(value: unknown): LogEntry {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.timestamp !== "string" ||
    !Number.isFinite(Date.parse(value.timestamp)) ||
    !isLogLevel(value.level) ||
    !isLogSource(value.source) ||
    typeof value.message !== "string" ||
    !(value.context === undefined || isRecord(value.context))
  ) {
    throw new ApiError(502, "invalid_logs_response", "The API returned an invalid log entry.");
  }

  return {
    id: value.id,
    timestamp: value.timestamp,
    level: value.level,
    source: value.source,
    message: value.message,
    ...(value.context ? { context: value.context } : {}),
  };
}

export async function listLogs(
  filters: LogFilters = {},
  signal?: AbortSignal
): Promise<LogEntry[]> {
  const response = await authenticatedRequest<unknown>(
    `/api/system/logs${buildLogQuery(filters)}`,
    { signal }
  );
  if (!isRecord(response) || !Array.isArray(response.entries)) {
    throw new ApiError(502, "invalid_logs_response", "The API returned an invalid log list.");
  }
  return response.entries.map(parseLogEntry);
}

/** The API answers 404 when the logs viewer is disabled in the environment. */
export function isLogsViewerDisabled(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** The API answers 403 when the account is not on the logs allowlist. */
export function isLogsAccessRestricted(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}
