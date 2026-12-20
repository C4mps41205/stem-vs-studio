import { describe, expect, it } from "vitest";
import {
  MAX_LYRICS_CONTENT_LENGTH,
  projectIdParamSchema,
  upsertLyricsSchema,
} from "./lyrics.schemas.js";

describe("lyrics schemas", () => {
  it("accepts content up to the maximum length and rejects longer content", () => {
    expect(
      upsertLyricsSchema.parse({ content: "a".repeat(MAX_LYRICS_CONTENT_LENGTH) }).content
    ).toHaveLength(MAX_LYRICS_CONTENT_LENGTH);
    expect(() =>
      upsertLyricsSchema.parse({ content: "a".repeat(MAX_LYRICS_CONTENT_LENGTH + 1) })
    ).toThrow();
  });

  it("requires content but allows clearing it", () => {
    expect(() => upsertLyricsSchema.parse({})).toThrow();
    expect(upsertLyricsSchema.parse({ content: "" }).content).toBe("");
  });

  it("trims and bounds the optional language", () => {
    expect(upsertLyricsSchema.parse({ content: "", language: "  pt-BR " }).language).toBe("pt-BR");
    expect(upsertLyricsSchema.parse({ content: "" }).language).toBeUndefined();
    expect(() => upsertLyricsSchema.parse({ content: "", language: "" })).toThrow();
    expect(() => upsertLyricsSchema.parse({ content: "", language: "x".repeat(36) })).toThrow();
  });

  it("accepts timed segments", () => {
    const segments = [
      { startMs: 0, endMs: 1200, text: "line one" },
      { startMs: 1200, text: "line two" },
    ];
    expect(upsertLyricsSchema.parse({ content: "line one", segments }).segments).toEqual(segments);
  });

  it("rejects malformed segments", () => {
    expect(() => upsertLyricsSchema.parse({ content: "", segments: {} })).toThrow();
    expect(() =>
      upsertLyricsSchema.parse({ content: "", segments: [{ startMs: -1, text: "x" }] })
    ).toThrow();
    expect(() =>
      upsertLyricsSchema.parse({ content: "", segments: [{ startMs: 1.5, text: "x" }] })
    ).toThrow();
    expect(() =>
      upsertLyricsSchema.parse({ content: "", segments: [{ startMs: 10, endMs: 5, text: "x" }] })
    ).toThrow();
    expect(() => upsertLyricsSchema.parse({ content: "", segments: [{ startMs: 0 }] })).toThrow();
  });

  it("validates project id parameters", () => {
    const projectId = "00000000-0000-4000-8000-000000000003";
    expect(projectIdParamSchema.parse(projectId)).toBe(projectId);
    expect(() => projectIdParamSchema.parse("not-a-uuid")).toThrow();
  });

  it("rejects uuid-like strings that are not RFC 9562 (zod 4 strictness)", () => {
    expect(() => projectIdParamSchema.parse("00000000-0000-0000-0000-000000000003")).toThrow();
    expect(projectIdParamSchema.parse("00000000-0000-4000-8000-000000000000")).toBe(
      "00000000-0000-4000-8000-000000000000"
    );
  });
});
