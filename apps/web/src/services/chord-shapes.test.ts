import { describe, expect, it } from "vitest";
import { buildGuitarChordShape, chordTonePitchClasses, parseChordLabel } from "./chord-shapes";

describe("chord shapes", () => {
  it("parses major, minor and invalid labels", () => {
    expect(parseChordLabel("C")).toMatchObject({ root: 0, quality: "major" });
    expect(parseChordLabel("F#m")).toMatchObject({ root: 6, quality: "minor" });
    expect(parseChordLabel("N.C.")).toBeNull();
  });

  it("returns root, third and fifth pitch classes", () => {
    expect(chordTonePitchClasses("C")).toEqual([0, 4, 7]);
    expect(chordTonePitchClasses("Am")).toEqual([9, 0, 4]);
    expect(chordTonePitchClasses("N.C.")).toEqual([]);
  });

  it("uses open shapes when available", () => {
    expect(buildGuitarChordShape("C")).toMatchObject({
      frets: [null, 3, 2, 0, 1, 0],
      baseFret: 0,
    });
    expect(buildGuitarChordShape("Am")?.frets).toEqual([null, 0, 2, 2, 1, 0]);
  });

  it("generates movable barre shapes for other chords", () => {
    expect(buildGuitarChordShape("F")).toMatchObject({
      frets: [1, 3, 3, 2, 1, 1],
      baseFret: 1,
      barre: { fret: 1, fromString: 0, toString: 5 },
    });
    expect(buildGuitarChordShape("Bm")).toMatchObject({
      frets: [null, 2, 4, 4, 3, 2],
      baseFret: 2,
    });
  });

  it("returns null for a no-chord label", () => {
    expect(buildGuitarChordShape("N.C.")).toBeNull();
  });
});
