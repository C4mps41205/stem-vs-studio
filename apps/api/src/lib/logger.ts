import { randomUUID } from "node:crypto";
import pino from "pino";
import { loadEnv } from "../config.js";
import { logStore, type LogEntry, type LogLevel } from "../modules/system/logs.store.js";
import { sanitizeContext } from "./sanitize.js";

/**
 * Structured API logger.
 *
 * Every record is written to stdout as JSON and mirrored into the bounded
 * in-memory buffer that backs the system logs viewer. The buffer destination
 * must never throw: logging failures cannot break request handling.
 */

export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers.referer",
  'req.headers["x-api-key"]',
  'req.headers["x-auth-token"]',
  'req.headers["proxy-authorization"]',
  'res.headers["set-cookie"]',
  "req.body",
  "*.req.body",
  "password",
  "*.password",
  "*.*.password",
  "token",
  "*.token",
  "*.*.token",
  "secret",
  "*.secret",
  "*.*.secret",
  "apiKey",
  "*.apiKey",
  "*.*.apiKey",
  "refreshToken",
  "*.refreshToken",
  "*.*.refreshToken",
  "accessToken",
  "*.accessToken",
  "*.*.accessToken",
];

const ERROR_FIELDS = ["message", "stack", "status", "statusCode", "code"] as const;

/**
 * Whitelists error fields. Enumerable extras (for example `body` on malformed
 * JSON parse errors) can contain credentials and must never be logged.
 */
export function serializeError(error: unknown): Record<string, unknown> {
  if (!error || typeof error !== "object") return {};
  const source = error as Record<string, unknown>;
  const type =
    typeof source.type === "string"
      ? source.type
      : typeof source.name === "string"
        ? source.name
        : "Error";
  const serialized: Record<string, unknown> = { type };
  for (const field of ERROR_FIELDS) {
    const value = source[field];
    if (typeof value === "string" || typeof value === "number") serialized[field] = value;
  }
  return serialized;
}

/**
 * Keeps only method, path and connection metadata from HTTP request logs.
 * Query strings can carry reset/verification tokens and `req.body` must never
 * be logged, so both are dropped.
 */
export function serializeRequest(request: Record<string, unknown>): Record<string, unknown> {
  const url = typeof request.url === "string" ? request.url : "";
  return {
    id: request.id,
    method: request.method,
    url: url.split("?")[0],
    headers: request.headers,
    remoteAddress: request.remoteAddress,
    remotePort: request.remotePort,
  };
}

const LEVELS_BY_RANK: Array<{ min: number; level: LogLevel }> = [
  { min: 50, level: "error" },
  { min: 40, level: "warn" },
  { min: 30, level: "info" },
  { min: 0, level: "debug" },
];

const IGNORED_RECORD_KEYS = new Set(["level", "time", "msg", "pid", "hostname", "service"]);

export function mapPinoLevel(level: unknown): LogLevel | undefined {
  if (typeof level === "number") {
    return LEVELS_BY_RANK.find((candidate) => level >= candidate.min)?.level;
  }
  if (typeof level === "string") {
    const normalized = level.toLowerCase();
    if (normalized === "fatal" || normalized === "error") return "error";
    if (normalized === "warn") return "warn";
    if (normalized === "info") return "info";
    if (normalized === "debug" || normalized === "trace") return "debug";
  }
  return undefined;
}

export function toLogEntry(record: Record<string, unknown>): LogEntry | undefined {
  const level = mapPinoLevel(record.level);
  if (!level) return undefined;

  const time = typeof record.time === "number" ? record.time : Date.now();
  const contextSource: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!IGNORED_RECORD_KEYS.has(key)) contextSource[key] = value;
  }
  const context =
    Object.keys(contextSource).length > 0 ? sanitizeContext(contextSource) : undefined;

  return {
    id: randomUUID(),
    timestamp: new Date(time).toISOString(),
    level,
    source: "api",
    message: typeof record.msg === "string" ? record.msg : "",
    ...(context ? { context } : {}),
  };
}

function ingest(line: string): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const record = JSON.parse(trimmed) as Record<string, unknown>;
    const entry = toLogEntry(record);
    if (entry) logStore.append(entry);
  } catch {
    // Malformed lines are ignored; the buffer must never break logging.
  }
}

export const bufferDestination: pino.DestinationStream = {
  write(chunk: string): void {
    for (const line of chunk.split("\n")) ingest(line);
  },
};

/**
 * Paths excluded from HTTP access logs: health checks and the logs viewer
 * itself, whose polling would otherwise fill the buffer with its own requests.
 */
export function shouldIgnoreRequest(url: string): boolean {
  const path = url.split("?")[0];
  return path === "/health" || path === "/api/system/logs" || path.startsWith("/api/system/logs/");
}

let logger: pino.Logger | undefined;

export function buildLoggerOptions(level: string): pino.LoggerOptions {
  return {
    level,
    base: { service: "stem-vs-studio-api" },
    serializers: { err: serializeError, req: serializeRequest },
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  };
}

function createLogger(): pino.Logger {
  const env = loadEnv();
  return pino(
    buildLoggerOptions(env.LOG_LEVEL),
    pino.multistream([
      { level: env.LOG_LEVEL, stream: process.stdout },
      { level: "trace", stream: bufferDestination },
    ])
  );
}

/** Lazily creates the shared logger so importing this module never requires a full env. */
export function getLogger(): pino.Logger {
  logger ??= createLogger();
  return logger;
}
