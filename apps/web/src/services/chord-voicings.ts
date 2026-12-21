import {
  buildGuitarChordShape,
  parseChordLabel,
  type GuitarChordShape,
  type ParsedChord,
} from "./chord-shapes";

export type GuitarTuningPreset = {
  id: string;
  label: string;
  stringCount: number;
  /** Low string to high string pitch classes. */
  tuning: number[];
};

export const GUITAR_TUNINGS: readonly GuitarTuningPreset[] = [
  { id: "standard-6", label: "6-string standard", stringCount: 6, tuning: [4, 9, 2, 7, 11, 4] },
  { id: "drop-d-6", label: "6-string Drop D", stringCount: 6, tuning: [2, 9, 2, 7, 11, 4] },
  { id: "drop-c-6", label: "6-string Drop C", stringCount: 6, tuning: [0, 7, 0, 5, 9, 2] },
  {
    id: "standard-7",
    label: "7-string standard (B)",
    stringCount: 7,
    tuning: [11, 4, 9, 2, 7, 11, 4],
  },
  { id: "drop-a-7", label: "7-string Drop A", stringCount: 7, tuning: [9, 4, 9, 2, 7, 11, 4] },
  {
    id: "standard-8",
    label: "8-string standard (F#)",
    stringCount: 8,
    tuning: [6, 11, 4, 9, 2, 7, 11, 4],
  },
  { id: "drop-e-8", label: "8-string Drop E", stringCount: 8, tuning: [4, 11, 4, 9, 2, 7, 11, 4] },
];

export type GuitarShapeOption = GuitarChordShape & {
  name: string;
  score: number;
};

function chordToneSet(parsed: ParsedChord): Set<number> {
  return new Set(parsed.intervals.map((interval) => (parsed.root + interval) % 12));
}

function generateGuitarShape(
  parsed: ParsedChord,
  tuning: number[],
  rootString: number,
  rootFret: number
): GuitarShapeOption | null {
  const tones = chordToneSet(parsed);
  const windowStart = rootFret <= 1 ? 0 : rootFret - 1;
  const windowEnd = windowStart + 4;
  const frets: Array<number | null> = tuning.map((openPitch, stringIndex) => {
    if (stringIndex < rootString) return null;
    if (stringIndex === rootString) return rootFret;
    const candidates: number[] = [];
    for (let fret = Math.max(0, windowStart); fret <= windowEnd; fret += 1) {
      if (tones.has((openPitch + fret) % 12)) candidates.push(fret);
    }
    if (candidates.length === 0) return null;
    return candidates.sort(
      (left, right) => Math.abs(left - rootFret) - Math.abs(right - rootFret)
    )[0];
  });

  const sounded = frets.filter((fret): fret is number => fret !== null);
  if (sounded.length < 3) return null;
  const covered = new Set(
    frets
      .map((fret, stringIndex) => (fret === null ? null : (tuning[stringIndex] + fret) % 12))
      .filter((value): value is number => value !== null)
  );
  if (!covered.has(parsed.root)) return null;

  const positive = sounded.filter((fret) => fret > 0);
  const baseFret = positive.length > 0 ? Math.min(...positive) : 0;
  const span = positive.length > 0 ? Math.max(...positive) - baseFret : 0;
  const lowestString = frets.findIndex((fret) => fret !== null);
  const lowestIsRoot = (tuning[lowestString] + (frets[lowestString] ?? 0)) % 12 === parsed.root;
  let score = covered.size * 10 + sounded.length * 2 + (lowestIsRoot ? 8 : 0);
  score += span <= 4 ? 5 : -span * 2;
  if (baseFret > 1) score -= frets.filter((fret) => fret === 0).length * 3;
  if (sounded.length > 6) score -= (sounded.length - 6) * 2;

  const barreStrings = frets
    .map((fret, index) => (fret === baseFret ? index : null))
    .filter((index): index is number => index !== null);
  const barre =
    baseFret > 0 && barreStrings.length > 1
      ? {
          fret: baseFret,
          fromString: barreStrings[0],
          toString: barreStrings.at(-1) ?? barreStrings[0],
        }
      : null;

  return {
    label: parsed.label,
    frets,
    baseFret,
    barre,
    name: rootFret === 0 ? "Open position" : `Barre at ${rootFret}`,
    score,
  };
}

export function buildGuitarShapeOptions(
  label: string,
  options: { stringCount?: number; tuning?: number[] } = {}
): GuitarShapeOption[] {
  const parsed = parseChordLabel(label);
  if (!parsed) return [];
  const requestedCount = options.tuning?.length ?? options.stringCount ?? 6;
  const preset =
    GUITAR_TUNINGS.find((candidate) => candidate.stringCount === requestedCount) ??
    GUITAR_TUNINGS[0];
  const tuning =
    options.tuning && options.tuning.length > 0 ? options.tuning : preset.tuning.slice();
  const stringCount = Math.max(6, Math.min(8, options.stringCount ?? tuning.length));
  const normalizedTuning =
    tuning.length === stringCount
      ? tuning
      : [...new Array(Math.max(0, stringCount - tuning.length)).fill(tuning[0]), ...tuning].slice(
          -stringCount
        );

  const shapes: GuitarShapeOption[] = [];
  if (stringCount === 6 && preset.id === "standard-6") {
    const open = buildGuitarChordShape(label);
    if (open) shapes.push({ ...open, name: "Open position", score: 100 });
  }

  for (let rootString = 0; rootString < stringCount; rootString += 1) {
    for (let fret = 0; fret <= 12; fret += 1) {
      if ((normalizedTuning[rootString] + fret) % 12 !== parsed.root) continue;
      const shape = generateGuitarShape(parsed, normalizedTuning, rootString, fret);
      if (shape) shapes.push(shape);
    }
  }

  const seen = new Set<string>();
  return shapes
    .sort((left, right) => right.score - left.score)
    .filter((shape) => {
      const key = shape.frets.join(",");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6);
}

export type PianoVoicingNote = {
  pitchClass: number;
  octave: number;
  hand: "left" | "right";
};

export type PianoVoicing = {
  name: string;
  notes: PianoVoicingNote[];
};

function noteForInterval(root: number, interval: number, hand: "left" | "right"): PianoVoicingNote {
  const absolute = root + interval;
  return {
    pitchClass: absolute % 12,
    octave: 4 + Math.floor(absolute / 12),
    hand,
  };
}

export function buildPianoVoicings(label: string): PianoVoicing[] {
  const parsed = parseChordLabel(label);
  if (!parsed) return [];
  const intervals = parsed.intervals;
  const voicings: PianoVoicing[] = [];
  const names = ["Root position", "1st inversion", "2nd inversion", "3rd inversion"];

  for (let inversion = 0; inversion < Math.min(intervals.length, 4); inversion += 1) {
    const rotated = [
      ...intervals.slice(inversion),
      ...intervals.slice(0, inversion).map((interval) => interval + 12),
    ];
    voicings.push({
      name: names[inversion] ?? `Inversion ${inversion}`,
      notes: rotated.map((interval) => noteForInterval(parsed.root, interval, "right")),
    });
  }

  voicings.push({
    name: "Open (left root)",
    notes: [
      noteForInterval(parsed.root, 0, "left"),
      ...intervals.slice(1).map((interval) => noteForInterval(parsed.root, interval, "right")),
    ],
  });
  voicings.push({
    name: "Wide",
    notes: [
      noteForInterval(parsed.root, 0, "left"),
      noteForInterval(parsed.root, 7, "left"),
      ...intervals
        .filter((interval) => interval % 12 !== 0 && interval % 12 !== 7)
        .map((interval) => noteForInterval(parsed.root, interval + 12, "right")),
    ],
  });

  const seen = new Set<string>();
  return voicings.filter((voicing) => {
    const key = voicing.notes
      .map((note) => `${note.pitchClass}:${note.octave}:${note.hand}`)
      .join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type ChordRole = "root" | "third" | "fifth" | "seventh" | "extension";

export function chordRole(parsed: ParsedChord, pitchClass: number): ChordRole {
  const relative = (pitchClass - parsed.root + 12) % 12;
  if (relative === 0) return "root";
  if (relative === 3 || relative === 4) return "third";
  if (relative === 6 || relative === 7 || relative === 8) return "fifth";
  if (relative === 10 || relative === 11) return "seventh";
  return "extension";
}
