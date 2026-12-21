import { describe, expect, it } from "vitest";
import { SEPARATION_MODEL_IDS } from "../../lib/separation-models.js";
import {
  MAX_GUIDE_CUES,
  MAX_TEMPO_MAP_ENTRIES,
  MAX_TIMELINE_MARKERS,
  separationModelSchema,
  timelineVersionInputSchema,
  timelineVersionsQuerySchema,
} from "./projects.schemas.js";

describe("separation model input", () => {
  it("accepts every registered Spleeter and Demucs model", () => {
    for (const modelId of SEPARATION_MODEL_IDS) {
      expect(separationModelSchema.parse(modelId)).toBe(modelId);
    }
  });

  it("rejects unknown models", () => {
    expect(() => separationModelSchema.parse("demucs")).toThrow();
    expect(() => separationModelSchema.parse("3stems")).toThrow();
  });
});

describe("timeline version input", () => {
  it("requires bpm for a fixed timeline", () => {
    const result = timelineVersionInputSchema.safeParse({ bpmMode: "fixed" });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ["bpm"] })])
    );
  });

  it("requires a tempo map for an auto_map timeline", () => {
    const result = timelineVersionInputSchema.safeParse({ bpmMode: "auto_map", tempoMap: [] });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ["tempoMap"] })])
    );
  });

  it("accepts an auto_map timeline with a tempo map", () => {
    const parsed = timelineVersionInputSchema.parse({
      bpmMode: "auto_map",
      tempoMap: [{ positionMs: 0, bpm: 120 }],
    });

    expect(parsed.tempoMap).toEqual([{ positionMs: 0, bpm: 120 }]);
  });

  it("applies defaults for source, bpm mode, click settings and collections", () => {
    const parsed = timelineVersionInputSchema.parse({ bpm: 120 });

    expect(parsed).toMatchObject({
      source: "manual",
      bpmMode: "fixed",
      beatOffsetMs: 0,
      timeSignatureNum: 4,
      timeSignatureDen: 4,
      tempoMap: [],
      markers: [],
      guideCues: [],
      clickSettings: { timbre: "click", subdivision: "1", accent: true, countInBars: 1 },
    });
  });

  it("rejects out-of-range bpm, time signature and beat offset", () => {
    expect(() => timelineVersionInputSchema.parse({ bpm: 39 })).toThrow();
    expect(() => timelineVersionInputSchema.parse({ bpm: 241 })).toThrow();
    expect(() => timelineVersionInputSchema.parse({ bpm: 120, timeSignatureNum: 17 })).toThrow();
    expect(() => timelineVersionInputSchema.parse({ bpm: 120, beatOffsetMs: 60001 })).toThrow();
  });

  it("bounds markers, guide cues and tempo map entries", () => {
    const markers = Array.from({ length: MAX_TIMELINE_MARKERS + 1 }, (_, index) => ({
      label: `Marker ${index}`,
      positionMs: index,
    }));
    expect(() => timelineVersionInputSchema.parse({ bpm: 120, markers })).toThrow();

    const guideCues = Array.from({ length: MAX_GUIDE_CUES + 1 }, () => ({
      trackId: "00000000-0000-4000-8000-000000000001",
      cueAssetId: "00000000-0000-4000-8000-000000000002",
      startMs: 0,
    }));
    expect(() => timelineVersionInputSchema.parse({ bpm: 120, guideCues })).toThrow();

    const tempoMap = Array.from({ length: MAX_TEMPO_MAP_ENTRIES + 1 }, (_, index) => ({
      positionMs: index,
      bpm: 120,
    }));
    expect(() => timelineVersionInputSchema.parse({ bpmMode: "auto_map", tempoMap })).toThrow();
  });

  it("rejects positions that do not fit a PostgreSQL INTEGER", () => {
    expect(() =>
      timelineVersionInputSchema.parse({
        bpm: 120,
        markers: [{ label: "Too far", positionMs: 2_147_483_648 }],
      })
    ).toThrow();
    expect(() =>
      timelineVersionInputSchema.parse({
        bpm: 120,
        guideCues: [
          {
            trackId: "00000000-0000-4000-8000-000000000001",
            cueAssetId: "00000000-0000-4000-8000-000000000002",
            startMs: 2_147_483_648,
          },
        ],
      })
    ).toThrow();
  });
});

describe("timeline versions query", () => {
  it("defaults the limit and bounds it", () => {
    expect(timelineVersionsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(timelineVersionsQuerySchema.parse({ limit: "50" })).toEqual({ limit: 50 });
    expect(() => timelineVersionsQuerySchema.parse({ limit: "0" })).toThrow();
    expect(() => timelineVersionsQuerySchema.parse({ limit: "101" })).toThrow();
  });
});
