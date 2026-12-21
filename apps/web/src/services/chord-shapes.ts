/**
 * Turns the detector's chord labels into simple instrument shapes.
 *
 * Guitar shapes are generated from movable E/A major and Em/Am minor barre
 * forms, with a small open-chord table for the common beginner shapes. This is
 * a visual aid, not a full fingering database.
 */

const NATURAL_PITCH_CLASSES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

export type ParsedChord = {
  root: number;
  quality: "major" | "minor";
  label: string;
};

export type GuitarChordShape = {
  label: string;
  /** Low E to high E; null means muted, 0 means open. */
  frets: Array<number | null>;
  baseFret: number;
  barre: { fret: number; fromString: number; toString: number } | null;
};

export function parseChordLabel(label: string): ParsedChord | null {
  const match = /^([A-G])(#|b)?(m)?$/.exec(label.trim());
  if (!match) return null;
  let root = NATURAL_PITCH_CLASSES[match[1]];
  if (match[2] === "#") root += 1;
  if (match[2] === "b") root -= 1;
  return {
    root: ((root % 12) + 12) % 12,
    quality: match[3] === "m" ? "minor" : "major",
    label: label.trim(),
  };
}

/** Root, third and fifth pitch classes for the detected triad. */
export function chordTonePitchClasses(label: string): number[] {
  const parsed = parseChordLabel(label);
  if (!parsed) return [];
  const third = parsed.quality === "minor" ? 3 : 4;
  return [parsed.root, (parsed.root + third) % 12, (parsed.root + 7) % 12];
}

type OpenShape = { frets: Array<number | null>; barre?: GuitarChordShape["barre"] };

const OPEN_GUITAR_SHAPES: Record<string, OpenShape> = {
  C: { frets: [null, 3, 2, 0, 1, 0] },
  G: { frets: [3, 2, 0, 0, 0, 3] },
  D: { frets: [null, null, 0, 2, 3, 2] },
  A: { frets: [null, 0, 2, 2, 2, 0] },
  E: { frets: [0, 2, 2, 1, 0, 0] },
  Am: { frets: [null, 0, 2, 2, 1, 0] },
  Em: { frets: [0, 2, 2, 0, 0, 0] },
  Dm: { frets: [null, null, 0, 2, 3, 1] },
};

function shiftedShape(
  label: string,
  relative: Array<number | null>,
  baseFret: number,
  barreStrings: [number, number] | null
): GuitarChordShape {
  return {
    label,
    frets: relative.map((fret) => (fret === null ? null : fret + baseFret)),
    baseFret,
    barre:
      baseFret > 0 && barreStrings
        ? { fret: baseFret, fromString: barreStrings[0], toString: barreStrings[1] }
        : null,
  };
}

function maxFret(shape: GuitarChordShape): number {
  return Math.max(0, ...shape.frets.map((fret) => fret ?? 0));
}

export function buildGuitarChordShape(label: string): GuitarChordShape | null {
  const parsed = parseChordLabel(label);
  if (!parsed) return null;
  const open = OPEN_GUITAR_SHAPES[parsed.label];
  if (open) {
    return {
      label: parsed.label,
      frets: [...open.frets],
      baseFret: 0,
      barre: open.barre ?? null,
    };
  }

  const root = parsed.root;
  if (parsed.quality === "major") {
    const eShape = shiftedShape(parsed.label, [0, 2, 2, 1, 0, 0], (root - 4 + 12) % 12, [0, 5]);
    const aShape = shiftedShape(parsed.label, [null, 0, 2, 2, 2, 0], (root - 9 + 12) % 12, [1, 5]);
    return maxFret(eShape) <= maxFret(aShape) ? eShape : aShape;
  }

  const eShape = shiftedShape(parsed.label, [0, 2, 2, 0, 0, 0], (root - 4 + 12) % 12, [0, 5]);
  const aShape = shiftedShape(parsed.label, [null, 0, 2, 2, 1, 0], (root - 9 + 12) % 12, [1, 5]);
  return maxFret(eShape) <= maxFret(aShape) ? eShape : aShape;
}
