import { sanitizeContext } from "../../lib/sanitize.js";

export type LogLevel = "error" | "warn" | "info" | "debug";
export type LogSource = "api" | "web";

export interface LogEntry {
  id: string;
  /** ISO 8601 timestamp. */
  timestamp: string;
  level: LogLevel;
  source: LogSource;
  message: string;
  context?: Record<string, unknown>;
}

export interface LogQuery {
  /** Minimum level to include (debug < info < warn < error). */
  level?: LogLevel;
  source?: LogSource;
  /** Maximum number of entries, 1..500. Defaults to 100. */
  limit?: number;
  /** ISO 8601 timestamp; only entries at or after it are returned. */
  since?: string;
}

export const LOG_BUFFER_MAX_ENTRIES = 500;
export const LOG_MESSAGE_MAX_LENGTH = 2000;
export const LOG_QUERY_DEFAULT_LIMIT = 100;
export const LOG_QUERY_MAX_LIMIT = 500;

const LEVEL_RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

function normalizeEntry(entry: LogEntry): LogEntry {
  const normalized: LogEntry = {
    id: entry.id,
    timestamp: entry.timestamp,
    level: entry.level,
    source: entry.source,
    message:
      entry.message.length > LOG_MESSAGE_MAX_LENGTH
        ? entry.message.slice(0, LOG_MESSAGE_MAX_LENGTH)
        : entry.message,
  };
  const context = entry.context ? sanitizeContext(entry.context) : undefined;
  if (context) normalized.context = context;
  return normalized;
}

function resolveLimit(limit: number | undefined): number {
  const requested =
    limit !== undefined && Number.isFinite(limit) ? Math.trunc(limit) : LOG_QUERY_DEFAULT_LIMIT;
  return Math.min(Math.max(requested, 1), LOG_QUERY_MAX_LIMIT);
}

/**
 * Bounded in-memory ring buffer backed by a fixed-size circular array.
 * `head` points at the oldest slot and `count` tracks how many slots are
 * filled, so appending/evicting is O(1). `query` walks from newest to oldest.
 */
export class LogStore {
  private readonly maxEntries: number;
  private entries: Array<LogEntry | undefined>;
  private head = 0;
  private count = 0;

  constructor(maxEntries: number = LOG_BUFFER_MAX_ENTRIES) {
    this.maxEntries = Math.max(1, Math.trunc(maxEntries));
    this.entries = new Array(this.maxEntries);
  }

  get size(): number {
    return this.count;
  }

  append(entry: LogEntry): void {
    const normalized = normalizeEntry(entry);
    if (this.count < this.maxEntries) {
      this.entries[(this.head + this.count) % this.maxEntries] = normalized;
      this.count += 1;
      return;
    }
    this.entries[this.head] = normalized;
    this.head = (this.head + 1) % this.maxEntries;
  }

  query(query: LogQuery = {}): LogEntry[] {
    const limit = resolveLimit(query.limit);
    const minRank = query.level ? LEVEL_RANK[query.level] : undefined;
    const sinceMs = query.since ? Date.parse(query.since) : Number.NaN;
    const results: LogEntry[] = [];

    for (let offset = this.count - 1; offset >= 0 && results.length < limit; offset -= 1) {
      const entry = this.entries[(this.head + offset) % this.maxEntries];
      if (!entry) continue;
      if (query.source && entry.source !== query.source) continue;
      if (minRank !== undefined && LEVEL_RANK[entry.level] < minRank) continue;
      if (!Number.isNaN(sinceMs) && Date.parse(entry.timestamp) < sinceMs) continue;
      results.push(entry);
    }

    return results;
  }

  clear(): void {
    this.entries = new Array(this.maxEntries);
    this.head = 0;
    this.count = 0;
  }
}

/** Application-wide log buffer shared by the logger and the system log routes. */
export const logStore = new LogStore();
