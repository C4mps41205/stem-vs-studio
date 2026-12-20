import { beforeEach, describe, expect, it } from "vitest";
import pino from "pino";
import {
  bufferDestination,
  buildLoggerOptions,
  mapPinoLevel,
  serializeError,
  serializeRequest,
  shouldIgnoreRequest,
  toLogEntry,
} from "./logger.js";
import { logStore } from "../modules/system/logs.store.js";

beforeEach(() => {
  logStore.clear();
});

describe("mapPinoLevel", () => {
  it.each([
    [10, "debug"],
    [20, "debug"],
    [30, "info"],
    [40, "warn"],
    [50, "error"],
    [60, "error"],
    ["trace", "debug"],
    ["debug", "debug"],
    ["info", "info"],
    ["warn", "warn"],
    ["error", "error"],
    ["fatal", "error"],
    ["silent", undefined],
    ["verbose", undefined],
    [undefined, undefined],
  ])("maps %j to %j", (input, expected) => {
    expect(mapPinoLevel(input)).toBe(expected);
  });
});

describe("toLogEntry", () => {
  it("converts a pino record into a LogEntry", () => {
    const entry = toLogEntry({
      level: 30,
      time: Date.UTC(2026, 0, 1),
      msg: "hello",
      pid: 1,
      hostname: "host",
      service: "api",
      keep: "value",
      password: "secret",
    });

    expect(entry).toMatchObject({
      level: "info",
      source: "api",
      message: "hello",
      timestamp: "2026-01-01T00:00:00.000Z",
      context: { keep: "value" },
    });
    expect(entry?.id).toBeTruthy();
  });

  it("ignores records without a known level", () => {
    expect(toLogEntry({ level: "silent", msg: "hidden" })).toBeUndefined();
    expect(toLogEntry({ msg: "missing level" })).toBeUndefined();
  });
});

describe("bufferDestination", () => {
  it("stores pino records in the in-memory buffer", () => {
    bufferDestination.write(JSON.stringify({ level: 40, time: 0, msg: "warned" }) + "\n");

    const [entry] = logStore.query();
    expect(entry).toMatchObject({
      level: "warn",
      source: "api",
      message: "warned",
      timestamp: "1970-01-01T00:00:00.000Z",
    });
  });

  it("handles multiple records in a single chunk", () => {
    const chunk =
      JSON.stringify({ level: 30, time: 0, msg: "first" }) +
      "\n" +
      JSON.stringify({ level: 30, time: 1, msg: "second" }) +
      "\n";

    bufferDestination.write(chunk);

    expect(logStore.query().map((entry) => entry.message)).toEqual(["second", "first"]);
  });

  it("redacts auth headers, referer, body and nested secret fields before storing", () => {
    const logger = pino(buildLoggerOptions("info"), bufferDestination);

    logger.info(
      {
        req: {
          url: "/api/system/logs?token=url-secret-value",
          headers: {
            authorization: "Bearer access-token-value",
            cookie: "session=cookie-value",
            referer: "https://app.example/reset?token=referer-secret-value",
            "x-api-key": "api-key-value",
            "x-auth-token": "auth-token-value",
            "proxy-authorization": "proxy-value",
          },
          body: { password: "body-password-value" },
        },
        password: "password-value",
        nested: { refreshToken: "refresh-value", keep: "ok" },
      },
      "hello"
    );

    const [entry] = logStore.query();
    const serialized = JSON.stringify(entry);
    for (const secret of [
      "access-token-value",
      "cookie-value",
      "referer-secret-value",
      "api-key-value",
      "auth-token-value",
      "proxy-value",
      "body-password-value",
      "password-value",
      "refresh-value",
      "url-secret-value",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(entry.context).toMatchObject({ nested: { keep: "ok" } });
    expect(entry.context?.req).toMatchObject({ url: "/api/system/logs" });
    expect(entry.context?.req).not.toHaveProperty("body");
  });

  it("never throws on malformed input and keeps ingesting valid records", () => {
    expect(() => bufferDestination.write("{not json\n")).not.toThrow();
    expect(() => bufferDestination.write("")).not.toThrow();
    expect(() => bufferDestination.write("null\n")).not.toThrow();
    expect(() => bufferDestination.write("[1,2]\n")).not.toThrow();

    bufferDestination.write(JSON.stringify({ level: 30, msg: "still works" }) + "\n");

    expect(logStore.query()[0].message).toBe("still works");
  });
});

describe("serializeError", () => {
  it("keeps only whitelisted fields from raw errors", () => {
    const error = Object.assign(new SyntaxError("Unexpected token"), {
      body: '{"password":"SUPER-SECRET"}',
      status: 400,
      statusCode: 400,
      code: "ERR_PARSE",
      raw: { secret: "SUPER-SECRET" },
    });

    expect(serializeError(error)).toEqual({
      type: "SyntaxError",
      message: "Unexpected token",
      stack: expect.any(String),
      status: 400,
      statusCode: 400,
      code: "ERR_PARSE",
    });
  });

  it("keeps only whitelisted fields from pino-serialized errors", () => {
    expect(
      serializeError({
        type: "SyntaxError",
        message: "bad json",
        stack: "stack",
        body: '{"password":"SUPER-SECRET"}',
        status: 400,
        raw: {},
      })
    ).toEqual({ type: "SyntaxError", message: "bad json", stack: "stack", status: 400 });
  });

  it("handles non-object errors", () => {
    expect(serializeError(undefined)).toEqual({});
    expect(serializeError("boom")).toEqual({});
  });
});

describe("serializeRequest", () => {
  it("keeps method and path only, dropping query, params and body", () => {
    const serialized = serializeRequest({
      id: 1,
      method: "POST",
      url: "/api/auth/reset-password?token=SUPER-SECRET&email=a",
      headers: { referer: "https://app.example/reset?token=SUPER-SECRET" },
      body: { password: "SUPER-SECRET" },
      query: { token: "SUPER-SECRET" },
      params: { id: "1" },
      remoteAddress: "127.0.0.1",
      remotePort: 1234,
    });

    expect(serialized).toEqual({
      id: 1,
      method: "POST",
      url: "/api/auth/reset-password",
      headers: { referer: "https://app.example/reset?token=SUPER-SECRET" },
      remoteAddress: "127.0.0.1",
      remotePort: 1234,
    });
    expect(serialized).not.toHaveProperty("body");
    expect(serialized).not.toHaveProperty("query");
  });
});

describe("buildLoggerOptions", () => {
  it("produces safe records for errors carrying extra payloads", () => {
    const lines: string[] = [];
    const logger = pino(buildLoggerOptions("info"), { write: (line) => lines.push(line) });
    const error = Object.assign(new SyntaxError("Unexpected token"), {
      body: '{"password":"SUPER-SECRET"}',
      status: 400,
    });

    logger.error({ err: error }, "parse failed");

    const record = JSON.parse(lines[0]);
    expect(record.err).toEqual({
      type: "SyntaxError",
      message: "Unexpected token",
      stack: expect.any(String),
      status: 400,
    });
    expect(JSON.stringify(record)).not.toContain("SUPER-SECRET");
  });

  it("logs request URLs without query strings", () => {
    const lines: string[] = [];
    const logger = pino(buildLoggerOptions("info"), { write: (line) => lines.push(line) });

    logger.info(
      { req: { id: 1, method: "GET", url: "/api/system/logs?token=SUPER-SECRET" } },
      "request"
    );

    const record = JSON.parse(lines[0]);
    expect(record.req).toMatchObject({ method: "GET", url: "/api/system/logs" });
    expect(JSON.stringify(record)).not.toContain("SUPER-SECRET");
  });
});

describe("shouldIgnoreRequest", () => {
  it.each([
    ["/health", true],
    ["/health?check=1", true],
    ["/api/system/logs", true],
    ["/api/system/logs?level=info&limit=10", true],
    ["/api/system/logs/client", true],
    ["/api/system/logsXYZ", false],
    ["/api/projects", false],
    ["/", false],
  ])("returns %j for %j", (url, expected) => {
    expect(shouldIgnoreRequest(url)).toBe(expected);
  });
});
