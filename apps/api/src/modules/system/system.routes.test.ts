import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  env: {
    NODE_ENV: "test" as string,
    LOG_LEVEL: "info",
    LOGS_VIEWER_ENABLED: undefined as "true" | "false" | undefined,
    LOGS_VIEWER_ALLOWED_EMAILS: undefined as string | undefined,
  },
}));

vi.mock("../../lib/tokens.js", () => ({
  verifyAccessToken: mocks.verifyAccessToken,
}));

vi.mock("../../config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config.js")>();
  return {
    ...actual,
    loadEnv: () => mocks.env as unknown as ReturnType<typeof actual.loadEnv>,
  };
});

import express from "express";
import request from "supertest";
import { getLogger } from "../../lib/logger.js";
import { logStore, type LogEntry } from "./logs.store.js";
import { systemRouter } from "./system.routes.js";

const app = express();
app.use(express.json());
app.use("/api/system", systemRouter);
app.use(
  (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    getLogger().error({ err }, "unhandled error");
    res.status(500).json({ error: "internal_error" });
  }
);

const auth = { Authorization: "Bearer access-token" };
let seedSequence = 0;

function seedEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  seedSequence += 1;
  const entry: LogEntry = {
    id: `seed-${seedSequence}`,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, seedSequence)).toISOString(),
    level: "info",
    source: "api",
    message: `seed ${seedSequence}`,
    ...overrides,
  };
  logStore.append(entry);
  return entry;
}

beforeEach(() => {
  vi.clearAllMocks();
  logStore.clear();
  mocks.env.NODE_ENV = "test";
  mocks.env.LOG_LEVEL = "info";
  mocks.env.LOGS_VIEWER_ENABLED = "true";
  mocks.env.LOGS_VIEWER_ALLOWED_EMAILS = undefined;
  mocks.verifyAccessToken.mockReturnValue({
    sub: "user-1",
    email: "user@example.com",
    type: "access",
  });
});

describe("system log routes", () => {
  it("requires a bearer token", async () => {
    const getResponse = await request(app).get("/api/system/logs");
    expect(getResponse.status).toBe(401);
    expect(getResponse.body).toEqual({ error: "unauthorized" });

    const postResponse = await request(app)
      .post("/api/system/logs/client")
      .send({ entries: [{ level: "info", message: "hello" }] });
    expect(postResponse.status).toBe(401);
    expect(postResponse.body).toEqual({ error: "unauthorized" });
  });

  it("rejects an invalid access token", async () => {
    mocks.verifyAccessToken.mockImplementation(() => {
      throw new Error("invalid token");
    });

    const response = await request(app).get("/api/system/logs").set(auth);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("returns 404 when the viewer is explicitly disabled", async () => {
    mocks.env.LOGS_VIEWER_ENABLED = "false";

    const response = await request(app).get("/api/system/logs").set(auth);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
  });

  it.each(["development", "test", "production"])(
    "returns 404 when the viewer flag is unset (NODE_ENV=%s)",
    async (nodeEnv) => {
      mocks.env.NODE_ENV = nodeEnv;
      mocks.env.LOGS_VIEWER_ENABLED = undefined;

      const response = await request(app).get("/api/system/logs").set(auth);

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_found" });
    }
  );

  it("checks the viewer flag before validating the query", async () => {
    mocks.env.LOGS_VIEWER_ENABLED = "false";

    const response = await request(app).get("/api/system/logs?limit=0").set(auth);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
  });

  it("returns 404 for client logs when the viewer is disabled", async () => {
    mocks.env.LOGS_VIEWER_ENABLED = "false";

    const response = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [{ level: "info", message: "hello" }] });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
    expect(logStore.query()).toEqual([]);
  });

  it("allows the viewer in production when explicitly enabled", async () => {
    mocks.env.NODE_ENV = "production";
    mocks.env.LOGS_VIEWER_ENABLED = "true";

    const response = await request(app).get("/api/system/logs").set(auth);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ entries: [] });
  });

  it("allows any authenticated user when the allowlist is unset", async () => {
    const response = await request(app).get("/api/system/logs").set(auth);

    expect(response.status).toBe(200);
  });

  it("allows listed users case-insensitively", async () => {
    mocks.env.LOGS_VIEWER_ALLOWED_EMAILS = "other@example.com, User@Example.com ";

    const response = await request(app).get("/api/system/logs").set(auth);

    expect(response.status).toBe(200);
  });

  it("forbids authenticated users outside the allowlist", async () => {
    mocks.env.LOGS_VIEWER_ALLOWED_EMAILS = "other@example.com";

    const getResponse = await request(app).get("/api/system/logs").set(auth);
    expect(getResponse.status).toBe(403);
    expect(getResponse.body).toEqual({ error: "forbidden" });

    const postResponse = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [{ level: "info", message: "hello" }] });
    expect(postResponse.status).toBe(403);
    expect(postResponse.body).toEqual({ error: "forbidden" });
    expect(logStore.query()).toEqual([]);
  });

  it("hides the viewer (404) before checking the allowlist when disabled", async () => {
    mocks.env.LOGS_VIEWER_ENABLED = "false";
    mocks.env.LOGS_VIEWER_ALLOWED_EMAILS = "other@example.com";

    const response = await request(app).get("/api/system/logs").set(auth);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
  });

  it("returns entries newest first", async () => {
    const first = seedEntry();
    const second = seedEntry();

    const response = await request(app).get("/api/system/logs").set(auth);

    expect(response.status).toBe(200);
    expect(response.body.entries.map((entry: LogEntry) => entry.id)).toEqual([second.id, first.id]);
  });

  it("filters by level, source, since and limit", async () => {
    const infoApi = seedEntry({
      timestamp: "2026-01-01T00:00:00.000Z",
      level: "info",
      source: "api",
    });
    const warnWeb = seedEntry({
      timestamp: "2026-01-02T00:00:00.000Z",
      level: "warn",
      source: "web",
    });
    const errorWeb = seedEntry({
      timestamp: "2026-01-03T00:00:00.000Z",
      level: "error",
      source: "web",
    });
    const debugApi = seedEntry({
      timestamp: "2026-01-04T00:00:00.000Z",
      level: "debug",
      source: "api",
    });

    const byLevel = await request(app).get("/api/system/logs?level=warn").set(auth);
    expect(byLevel.body.entries.map((entry: LogEntry) => entry.id)).toEqual([
      errorWeb.id,
      warnWeb.id,
    ]);

    const bySource = await request(app).get("/api/system/logs?source=api").set(auth);
    expect(bySource.body.entries.map((entry: LogEntry) => entry.id)).toEqual([
      debugApi.id,
      infoApi.id,
    ]);

    const since = encodeURIComponent("2026-01-03T00:00:00.000Z");
    const bySince = await request(app).get(`/api/system/logs?since=${since}`).set(auth);
    expect(bySince.body.entries.map((entry: LogEntry) => entry.id)).toEqual([
      debugApi.id,
      errorWeb.id,
    ]);

    const byLimit = await request(app).get("/api/system/logs?limit=2").set(auth);
    expect(byLimit.body.entries.map((entry: LogEntry) => entry.id)).toEqual([
      debugApi.id,
      errorWeb.id,
    ]);
  });

  it("rejects invalid query parameters", async () => {
    const invalidQueries = [
      "limit=0",
      "limit=501",
      "limit=abc",
      "source=desktop",
      "level=verbose",
      "since=yesterday",
    ];

    for (const queryString of invalidQueries) {
      const response = await request(app).get(`/api/system/logs?${queryString}`).set(auth);
      expect(response.status, queryString).toBe(400);
      expect(response.body.error, queryString).toBe("validation_error");
    }
  });

  it("accepts client entries with source forced to web and context sanitized", async () => {
    const recentTimestamp = new Date(Date.now() - 60_000).toISOString();
    const response = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({
        entries: [
          {
            level: "warn",
            message: "render failed",
            source: "api",
            context: {
              password: "p",
              nested: { token: "t", keep: "k" },
              safe: "ok",
            },
          },
          { level: "info", message: "loaded", timestamp: recentTimestamp },
        ],
      });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ accepted: 2 });

    const listed = await request(app).get("/api/system/logs").set(auth);
    expect(listed.status).toBe(200);
    const entries = listed.body.entries as LogEntry[];
    expect(entries).toHaveLength(2);
    expect(entries.every((entry) => entry.source === "web")).toBe(true);
    expect(entries[0].message).toBe("loaded");
    expect(entries[0].timestamp).toBe(recentTimestamp);
    expect(entries[1].context).toEqual({ nested: { keep: "k" }, safe: "ok" });
    expect(Number.isNaN(Date.parse(entries[1].timestamp))).toBe(false);
    expect(entries[0].id).not.toBe(entries[1].id);
  });

  it("clamps client timestamps that deviate more than 5 minutes from server time", async () => {
    const before = Date.now();
    const recentTimestamp = new Date(Date.now() - 60_000).toISOString();
    const staleTimestamp = "2020-01-01T00:00:00.000Z";
    const futureTimestamp = "2030-01-01T00:00:00.000Z";

    const response = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({
        entries: [
          { level: "info", message: "stale", timestamp: staleTimestamp },
          { level: "info", message: "future", timestamp: futureTimestamp },
          { level: "info", message: "recent", timestamp: recentTimestamp },
        ],
      });

    expect(response.status).toBe(201);
    const entries = logStore.query();
    const byMessage = (message: string) => entries.find((entry) => entry.message === message)!;
    const after = Date.now();

    for (const message of ["stale", "future"]) {
      const time = Date.parse(byMessage(message).timestamp);
      expect(time).toBeGreaterThanOrEqual(before);
      expect(time).toBeLessThanOrEqual(after);
    }
    expect(byMessage("recent").timestamp).toBe(recentTimestamp);
  });

  it("accepts an empty batch", async () => {
    const response = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [] });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ accepted: 0 });
  });

  it("rejects client payloads over the caps", async () => {
    const tooManyEntries = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({
        entries: Array.from({ length: 21 }, () => ({ level: "info", message: "entry" })),
      });
    expect(tooManyEntries.status).toBe(400);
    expect(tooManyEntries.body.error).toBe("validation_error");

    const tooLongMessage = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [{ level: "info", message: "x".repeat(2001) }] });
    expect(tooLongMessage.status).toBe(400);

    const emptyMessage = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [{ level: "info", message: "" }] });
    expect(emptyMessage.status).toBe(400);

    const invalidLevel = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [{ level: "verbose", message: "hello" }] });
    expect(invalidLevel.status).toBe(400);

    const invalidTimestamp = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [{ level: "info", message: "hello", timestamp: "yesterday" }] });
    expect(invalidTimestamp.status).toBe(400);
  });

  it("never stores secrets from malformed JSON bodies", async () => {
    const secret = "fake-reset-token-SUPER-SECRET";

    const response = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .set("Content-Type", "application/json")
      .send(`{"password":"${secret}","resetToken":"${secret}"`);

    expect(response.status).toBe(500);
    const entries = logStore.query();
    const errorEntry = entries.find((entry) => entry.level === "error");
    expect(errorEntry).toBeDefined();
    expect(JSON.stringify(entries)).not.toContain(secret);
    expect(errorEntry?.context?.err).not.toHaveProperty("body");
    expect(errorEntry?.context?.err).toMatchObject({ type: "entity.parse.failed", status: 400 });
  });

  it("truncates oversized client context on store", async () => {
    const oversizedContext = Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [`key${index}`, "x".repeat(2000)])
    );

    const response = await request(app)
      .post("/api/system/logs/client")
      .set(auth)
      .send({ entries: [{ level: "info", message: "big context", context: oversizedContext }] });

    expect(response.status).toBe(201);
    expect(logStore.query()[0].context).toEqual({ truncated: true });
  });
});
