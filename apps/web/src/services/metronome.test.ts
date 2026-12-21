import { describe, expect, it } from "vitest";
import { beatScheduleTime, firstBeatIndexAtOrAfter } from "./metronome";

describe("metronome scheduling", () => {
  it("maps song time onto the audio context clock", () => {
    expect(beatScheduleTime(4, 0, 100)).toBe(104);
    expect(beatScheduleTime(2.5, 2, 100)).toBeCloseTo(100.5, 6);
  });

  it("delays clicks by the measured pitch-shift latency", () => {
    expect(beatScheduleTime(4, 0, 100, 0.12)).toBeCloseTo(104.12, 6);
  });

  it("ignores invalid or negative latency values", () => {
    expect(beatScheduleTime(4, 0, 100, -1)).toBe(104);
    expect(beatScheduleTime(4, 0, 100, Number.NaN)).toBe(104);
  });

  it("starts the beat grid at the timeline beat offset", () => {
    const beatSeconds = 0.5;

    expect(firstBeatIndexAtOrAfter(0, 1.25, beatSeconds)).toBe(0);
    expect(1.25 + firstBeatIndexAtOrAfter(0, 1.25, beatSeconds) * beatSeconds).toBe(1.25);
    expect(firstBeatIndexAtOrAfter(1.3, 1.25, beatSeconds)).toBe(1);
    expect(1.25 + firstBeatIndexAtOrAfter(1.3, 1.25, beatSeconds) * beatSeconds).toBe(1.75);
  });
});
