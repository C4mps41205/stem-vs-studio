import { describe, expect, it } from "vitest";
import {
  MAX_CONTEXT_ARRAY_ITEMS,
  MAX_CONTEXT_BYTES,
  sanitizeContext
} from "./sanitize.js";

describe("sanitizeContext", () => {
  it("returns undefined for non-object values", () => {
    expect(sanitizeContext(undefined)).toBeUndefined();
    expect(sanitizeContext(null)).toBeUndefined();
    expect(sanitizeContext("text")).toBeUndefined();
    expect(sanitizeContext(42)).toBeUndefined();
    expect(sanitizeContext([1, 2])).toBeUndefined();
  });

  it("handles circular references", () => {
    const value: Record<string, unknown> = { name: "root", nested: {} };
    (value.nested as Record<string, unknown>).parent = value;

    expect(sanitizeContext(value)).toEqual({ name: "root", nested: { parent: "[circular]" } });
  });

  it("serializes Date, Error and bigint values and drops unsupported ones", () => {
    expect(
      sanitizeContext({
        date: new Date("2026-01-01T00:00:00.000Z"),
        error: new Error("boom"),
        big: 10n,
        fn: () => undefined,
        missing: undefined
      })
    ).toEqual({
      date: "2026-01-01T00:00:00.000Z",
      error: { name: "Error", message: "boom" },
      big: "10"
    });
  });

  it("drops secret keys at any depth", () => {
    expect(
      sanitizeContext({
        Password: "p",
        outer: {
          "x-api-key": "k",
          nested: { refresh_token: "r", keep: 1 }
        },
        keep: true
      })
    ).toEqual({ outer: { nested: { keep: 1 } }, keep: true });
  });

  it("drops session, otp, jwt and csrf keys", () => {
    expect(
      sanitizeContext({
        sessionId: "s",
        otpCode: "o",
        jwt: "j",
        csrfToken: "c",
        nested: { userSession: "s", "X-CSRF": "c", keep: "ok" },
        keep: true
      })
    ).toEqual({ nested: { keep: "ok" }, keep: true });
  });

  it("keeps non-secret keys such as pin", () => {
    expect(sanitizeContext({ pin: "1234" })).toEqual({ pin: "1234" });
  });

  it("caps arrays", () => {
    const result = sanitizeContext({ items: Array.from({ length: 150 }, (_, index) => index) });

    expect(result?.items).toHaveLength(MAX_CONTEXT_ARRAY_ITEMS);
  });

  it("caps the depth", () => {
    const result = sanitizeContext({ a: { b: { c: { d: { e: { f: "deep" } } } } } });

    expect(JSON.stringify(result)).toContain("[truncated]");
  });

  it("caps long strings", () => {
    const result = sanitizeContext({ long: "x".repeat(5000) });

    expect((result?.long as string).length).toBe(2000);
  });

  it("replaces an oversized context with a truncation marker", () => {
    const oversized = Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [`key${index}`, "x".repeat(2000)])
    );

    const result = sanitizeContext(oversized);

    expect(result).toEqual({ truncated: true });
    expect(Buffer.byteLength(JSON.stringify(result), "utf8")).toBeLessThan(MAX_CONTEXT_BYTES);
  });
});
