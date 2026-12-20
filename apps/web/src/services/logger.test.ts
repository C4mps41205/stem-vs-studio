// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authState: { user: null as { id: string; email: string } | null },
  authenticatedRequest: vi.fn(),
  setApiFailureListener: vi.fn(),
}));

vi.mock("./auth", async () => {
  const { reactive } = await import("vue");
  // Mutations in tests must go through the proxy so the session watcher reacts.
  mocks.authState = reactive(mocks.authState);
  return {
    authState: mocks.authState,
    authenticatedRequest: mocks.authenticatedRequest,
  };
});

vi.mock("./api", () => ({
  setApiFailureListener: mocks.setApiFailureListener,
}));

type LoggerModule = typeof import("./logger");
let logger: LoggerModule;

beforeEach(async () => {
  vi.resetModules();
  mocks.authState.user = null;
  mocks.authenticatedRequest.mockReset().mockResolvedValue(undefined);
  mocks.setApiFailureListener.mockReset();
  logger = await import("./logger");
  logger.setLogLevel("silent");
});

afterEach(() => {
  logger.stopLogShipping();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("frontend logger", () => {
  it("keeps the local buffer bounded", () => {
    for (let index = 0; index < logger.LOG_BUFFER_LIMIT + 5; index += 1) {
      logger.recordLog("debug", `entry ${index}`);
    }

    const buffered = logger.getBufferedLogs();
    expect(buffered).toHaveLength(logger.LOG_BUFFER_LIMIT);
    expect(buffered[0]?.message).toBe("entry 5");
    expect(buffered.at(-1)?.message).toBe(`entry ${logger.LOG_BUFFER_LIMIT + 4}`);
  });

  it("truncates oversized messages and contexts but still ships the entry", () => {
    mocks.authState.user = { id: "user-1", email: "listener@example.com" };
    const transport = vi.fn().mockResolvedValue(undefined);
    logger.setLogTransport(transport);

    logger.recordLog("error", "x".repeat(5_000), { payload: "y".repeat(20_000) });

    expect(transport).toHaveBeenCalledTimes(1);
    const shipped = transport.mock.calls[0]?.[0] as Array<{
      message: string;
      context?: Record<string, unknown>;
    }>;
    const entry = shipped[0];
    expect(entry?.message).toHaveLength(logger.MAX_LOG_MESSAGE_LENGTH);
    expect(entry?.message.endsWith("…")).toBe(true);
    expect(entry?.context).toMatchObject({ truncated: true, originalBytes: expect.any(Number) });
    expect(JSON.stringify(entry?.context).length).toBeLessThanOrEqual(logger.MAX_LOG_CONTEXT_BYTES);
  });

  it("drops pending entries when the signed-in user changes", () => {
    mocks.authState.user = { id: "user-1", email: "one@example.com" };
    logger.recordLog("info", "user one entry");
    expect(logger.getBufferedLogs()).toHaveLength(1);

    mocks.authState.user = { id: "user-2", email: "two@example.com" };
    expect(logger.getBufferedLogs()).toHaveLength(0);

    logger.recordLog("info", "user two entry");
    mocks.authState.user = null;
    expect(logger.getBufferedLogs()).toHaveLength(0);
  });

  it("does not ship logs while signed out", async () => {
    const transport = vi.fn().mockResolvedValue(undefined);
    logger.setLogTransport(transport);

    logger.recordLog("error", "boom");
    await logger.flushLogs();

    expect(transport).not.toHaveBeenCalled();
    expect(logger.getBufferedLogs()).toHaveLength(1);
  });

  it("ships buffered entries in batches of at most 20 when authenticated", async () => {
    mocks.authState.user = { id: "user-1", email: "listener@example.com" };
    const transport = vi.fn().mockResolvedValue(undefined);
    logger.setLogTransport(transport);

    for (let index = 0; index < 25; index += 1) logger.recordLog("info", `entry ${index}`);
    await logger.flushLogs();

    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls[0]?.[0]).toHaveLength(20);
    expect(transport.mock.calls[1]?.[0]).toHaveLength(5);
    expect(logger.getBufferedLogs()).toHaveLength(0);
  });

  it("requests an immediate shipment for error entries", () => {
    mocks.authState.user = { id: "user-1", email: "listener@example.com" };
    const transport = vi.fn().mockResolvedValue(undefined);
    logger.setLogTransport(transport);

    logger.recordLog("error", "something broke");

    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0]?.[0]).toMatchObject({
      level: "error",
      message: "something broke",
    });
  });

  it("drops a failed batch silently", async () => {
    mocks.authState.user = { id: "user-1", email: "listener@example.com" };
    logger.setLogTransport(vi.fn().mockRejectedValue(new Error("offline")));
    logger.recordLog("info", "pending entry");

    await expect(logger.flushLogs()).resolves.toBeUndefined();
    expect(logger.getBufferedLogs()).toHaveLength(0);
  });

  it("flushes on the shipping interval", async () => {
    vi.useFakeTimers();
    mocks.authState.user = { id: "user-1", email: "listener@example.com" };
    const transport = vi.fn().mockResolvedValue(undefined);
    logger.setLogTransport(transport);
    logger.recordLog("info", "tick");

    const stop = logger.startLogShipping(1_000);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(transport).toHaveBeenCalledTimes(1);
    stop();
  });

  it("captures window errors and unhandled rejections", () => {
    logger.setLogTransport(vi.fn().mockResolvedValue(undefined));

    logger.handleWindowError({
      message: "Boom",
      filename: "app.js",
      lineno: 4,
      colno: 2,
      error: new Error("Boom"),
    } as ErrorEvent);
    logger.handleUnhandledRejection({ reason: new Error("Rejected") } as PromiseRejectionEvent);

    expect(logger.getBufferedLogs().map((entry) => entry.message)).toEqual([
      "Uncaught error: Boom",
      "Unhandled rejection: Rejected",
    ]);
  });

  it("captures Vue errors with the component info", () => {
    logger.handleVueError(new Error("Render failed"), null, "render function");

    const [entry] = logger.getBufferedLogs();
    expect(entry?.level).toBe("error");
    expect(entry?.message).toBe("Vue error (render function): Render failed");
    expect(entry?.context?.info).toBe("render function");
  });

  it("logs failed API requests with metadata only", () => {
    logger.logApiFailure({ method: "post", path: "/api/projects", status: 500 });
    logger.logApiFailure({ method: "GET", path: "/api/files/missing", status: 404 });
    logger.logApiFailure({ method: "GET", path: "/api/projects", status: 0 });

    const entries = logger.getBufferedLogs();
    expect(entries[0]).toMatchObject({
      level: "error",
      message: "POST /api/projects failed with HTTP 500",
      context: { method: "POST", path: "/api/projects", status: 500 },
    });
    expect(entries[1]?.level).toBe("warn");
    expect(entries[2]?.message).toBe("GET /api/projects failed with a network error");
    expect(JSON.stringify(entries)).not.toMatch(/authorization|bearer|accessToken/i);
  });

  it("never records failures of the log shipping endpoint itself", () => {
    logger.logApiFailure({ method: "POST", path: "/api/system/logs/client", status: 500 });
    logger.logApiFailure({ method: "GET", path: "/api/system/logs", status: 500 });

    expect(logger.getBufferedLogs()).toHaveLength(0);
  });

  it("wires the Vue error handler and the API failure observer when installed", () => {
    const app = { config: {} } as unknown as Parameters<LoggerModule["installLogging"]>[0];
    const cleanup = logger.installLogging(app);

    expect(mocks.setApiFailureListener).toHaveBeenCalledWith(logger.logApiFailure);
    app.config.errorHandler?.(new Error("oops"), null, "setup");
    expect(
      logger.getBufferedLogs().some((entry) => entry.message === "Vue error (setup): oops")
    ).toBe(true);

    cleanup();
    expect(mocks.setApiFailureListener).toHaveBeenLastCalledWith(null);
  });
});
