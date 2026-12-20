import log from "loglevel";
import { watch, type App } from "vue";
import { setApiFailureListener, type ApiFailureInfo } from "./api";
import { authState, authenticatedRequest } from "./auth";

export type LogLevel = "error" | "warn" | "info" | "debug";

/** Entry shape accepted by POST /api/system/logs/client. */
export type ClientLogEntry = {
  level: LogLevel;
  message: string;
  timestamp: string;
  context?: Record<string, unknown>;
};

export type LogTransport = (entries: ClientLogEntry[]) => Promise<unknown>;

export const LOG_BUFFER_LIMIT = 200;
export const LOG_SHIP_BATCH_SIZE = 20;
export const LOG_FLUSH_INTERVAL_MS = 5_000;
export const MAX_LOG_MESSAGE_LENGTH = 2_000;
export const MAX_LOG_CONTEXT_BYTES = 8 * 1024;

async function postLogs(entries: ClientLogEntry[]): Promise<void> {
  await authenticatedRequest("/api/system/logs/client", {
    method: "POST",
    body: { entries },
  });
}

let transport: LogTransport = postLogs;
const buffer: ClientLogEntry[] = [];
let shipping = false;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let bufferOwnerId: string | null = authState.user?.id ?? null;

// Buffered entries belong to the user that was signed in when they were
// recorded. Drop them on logout or an account switch so a shared browser
// never ships one user's logs with the next user's token.
watch(
  () => authState.user?.id ?? null,
  (userId) => {
    const previousId = bufferOwnerId;
    if (userId === previousId) return;
    if (previousId !== null) buffer.length = 0;
    bufferOwnerId = userId;
  },
  { flush: "sync" }
);

log.setLevel(import.meta.env.DEV ? "debug" : "info");

export function setLogLevel(level: "trace" | "debug" | "info" | "warn" | "error" | "silent"): void {
  log.setLevel(level);
}

export function setLogTransport(next: LogTransport | null): void {
  transport = next ?? postLogs;
}

export function getBufferedLogs(): readonly ClientLogEntry[] {
  return buffer;
}

function describeError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack };
  if (typeof error === "string" && error) return { message: error };
  return { message: "Unknown error" };
}

function compactContext(context: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(context).filter(([, value]) => value !== undefined));
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function truncate(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, Math.max(0, limit - 1))}…`;
}

/**
 * Mirrors the API's context cap: an oversized or unserializable context is
 * replaced by a small marker so the whole batch is not rejected.
 */
function capContext(context: Record<string, unknown>): Record<string, unknown> {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(context);
  } catch {
    return { truncated: true, note: "Context was not serializable." };
  }
  if (serialized === undefined) return { truncated: true, note: "Context was empty." };
  const bytes = utf8ByteLength(serialized);
  if (bytes <= MAX_LOG_CONTEXT_BYTES) return context;
  return { truncated: true, originalBytes: bytes };
}

/**
 * Records one entry in the bounded local buffer and prints it through
 * loglevel. Error entries request an immediate shipment. This function never
 * throws and never logs about its own failures, so it is safe to call from any
 * error path.
 */
export function recordLog(
  level: LogLevel,
  message: string,
  context?: Record<string, unknown>
): void {
  try {
    const safeMessage = truncate(message, MAX_LOG_MESSAGE_LENGTH);
    const safeContext = context ? capContext(context) : undefined;
    const entry: ClientLogEntry = {
      level,
      message: safeMessage,
      timestamp: new Date().toISOString(),
      ...(safeContext ? { context: safeContext } : {}),
    };
    buffer.push(entry);
    if (buffer.length > LOG_BUFFER_LIMIT) {
      buffer.splice(0, buffer.length - LOG_BUFFER_LIMIT);
    }
    try {
      log[level](safeMessage, safeContext ?? "");
    } catch {
      // Console output is best-effort.
    }
    if (level === "error") void flushLogs();
  } catch {
    // Logging must never break the caller.
  }
}

/**
 * Ships buffered entries in batches of at most 20 while a user is signed in.
 * A failed batch is dropped: log shipping is best-effort and must not retry
 * forever or surface errors.
 */
export async function flushLogs(): Promise<void> {
  if (shipping || !authState.user) return;
  shipping = true;
  try {
    while (authState.user && buffer.length > 0) {
      const batch = buffer.splice(0, LOG_SHIP_BATCH_SIZE);
      try {
        await transport(batch);
      } catch {
        break;
      }
    }
  } finally {
    shipping = false;
  }
}

export function stopLogShipping(): void {
  if (flushTimer === null) return;
  clearInterval(flushTimer);
  flushTimer = null;
}

export function startLogShipping(intervalMs = LOG_FLUSH_INTERVAL_MS): () => void {
  stopLogShipping();
  const timer = setInterval(() => {
    void flushLogs();
  }, intervalMs);
  // Do not keep a Node process (for example, a test runner) alive for the timer.
  const unref = (timer as unknown as { unref?: () => void }).unref;
  if (typeof unref === "function") unref.call(timer);
  flushTimer = timer;
  return stopLogShipping;
}

/** Logs a failed API request without bodies, headers or tokens. */
export function logApiFailure({ method, path, status }: ApiFailureInfo): void {
  // Shipping failures must not feed back into the shipping queue.
  if (path.startsWith("/api/system/logs")) return;
  const normalizedMethod = method.toUpperCase();
  const level: LogLevel = status === 0 || status >= 500 ? "error" : "warn";
  const outcome = status === 0 ? "a network error" : `HTTP ${status}`;
  recordLog(level, `${normalizedMethod} ${path} failed with ${outcome}`, {
    method: normalizedMethod,
    path,
    status,
  });
}

export function handleWindowError(event: ErrorEvent): void {
  const details = describeError(event.error);
  recordLog(
    "error",
    `Uncaught error: ${event.message || details.message}`,
    compactContext({
      filename: event.filename,
      line: event.lineno,
      column: event.colno,
      stack: details.stack,
    })
  );
}

export function handleUnhandledRejection(event: PromiseRejectionEvent): void {
  const details = describeError(event.reason);
  recordLog(
    "error",
    `Unhandled rejection: ${details.message}`,
    compactContext({ stack: details.stack })
  );
}

export function handleVueError(error: unknown, _instance: unknown, info: string): void {
  const details = describeError(error);
  recordLog(
    "error",
    `Vue error (${info}): ${details.message}`,
    compactContext({ info, stack: details.stack })
  );
}

export function installGlobalErrorCapture(): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("error", handleWindowError);
  window.addEventListener("unhandledrejection", handleUnhandledRejection);
  return () => {
    window.removeEventListener("error", handleWindowError);
    window.removeEventListener("unhandledrejection", handleUnhandledRejection);
  };
}

/**
 * Wires frontend log capture into the Vue app: the Vue error handler, browser
 * error events, the API failure observer and the periodic shipper.
 */
export function installLogging(app: Pick<App, "config">): () => void {
  const previousHandler = app.config.errorHandler;
  app.config.errorHandler = (error, instance, info) => {
    handleVueError(error, instance, info);
    previousHandler?.(error, instance, info);
  };
  setApiFailureListener(logApiFailure);
  const removeCapture = installGlobalErrorCapture();
  const stopShipping = startLogShipping();

  return () => {
    app.config.errorHandler = previousHandler;
    setApiFailureListener(null);
    removeCapture();
    stopShipping();
  };
}
