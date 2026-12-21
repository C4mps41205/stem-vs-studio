import { describe, expect, it } from "vitest";
import { chordPrecisionWarning, isChordEligibleTrack } from "./chord-eligibility";

describe("chord eligibility", () => {
  it.each(["guitar", "piano", "other"] as const)("accepts the %s stem", (stemKind) => {
    expect(isChordEligibleTrack({ kind: "stem", stemKind })).toBe(true);
  });

  it.each(["vocals", "drums", "bass"] as const)("rejects the %s stem", (stemKind) => {
    expect(isChordEligibleTrack({ kind: "stem", stemKind })).toBe(false);
  });

  it("accepts source and recorded tracks but not metronome", () => {
    expect(isChordEligibleTrack({ kind: "source", stemKind: null })).toBe(true);
    expect(isChordEligibleTrack({ kind: "recorded", stemKind: null })).toBe(true);
    expect(isChordEligibleTrack({ kind: "metronome", stemKind: null })).toBe(false);
  });

  it("warns about mixed-instrument tracks", () => {
    expect(chordPrecisionWarning({ kind: "source", stemKind: null })).toMatch(/accuracy/);
    expect(chordPrecisionWarning({ kind: "stem", stemKind: "other" })).toMatch(/accuracy/);
    expect(chordPrecisionWarning({ kind: "stem", stemKind: "guitar" })).toBe("");
  });
});
