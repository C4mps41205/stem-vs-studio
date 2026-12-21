/**
 * Lightweight chord detection over a decoded audio mix.
 *
 * The pipeline is chroma -> 24 major/minor triad templates -> Viterbi
 * smoothing -> timed segments. It deliberately reuses the FFT/chroma helpers
 * from key detection so the browser bundle does not need another analysis
 * dependency. The detector is a draft, not a transcription: real mixes with
 * drums, vocals and inversions will produce some wrong labels.
 */
import { computeMagnitudeSpectrum, frequencyToPitchClass } from "./key-detection";

export type ChordSegment = {
  startMs: number;
  endMs: number;
  label: string;
  confidence: number;
};

export type ChordTemplate = {
  label: string;
  root: number;
  quality: "major" | "minor";
  vector: readonly number[];
};

const PITCH_CLASS_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

const TRIAD_INTERVALS = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
} as const;

const MIN_CHORD_FREQUENCY = 65.41; // C2
const MAX_CHORD_FREQUENCY = 2093.0; // C7
const ANALYSIS_FFT_SIZE = 8192;
const MAX_ANALYSIS_SECONDS = 600;
const DEFAULT_SAMPLE_RATE = 44100;
const YIELD_EVERY_FRAMES = 24;
const MIN_SEGMENT_MS = 350;
const SELF_TRANSITION = 0.68;
const EMISSION_TEMPERATURE = 8;

/** Caps the buffer handed to the decoder so a huge upload cannot exhaust memory. */
export const MAX_CHORD_DETECTION_BYTES = 16 * 1024 * 1024;

function buildTemplate(root: number, quality: "major" | "minor"): ChordTemplate {
  const vector = new Array<number>(12).fill(0);
  for (const interval of TRIAD_INTERVALS[quality]) vector[(root + interval) % 12] = 1;
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return {
    label: `${PITCH_CLASS_NAMES[root]}${quality === "minor" ? "m" : ""}`,
    root,
    quality,
    vector: vector.map((value) => value / norm),
  };
}

export const CHORD_TEMPLATES: readonly ChordTemplate[] = Array.from({ length: 12 }, (_, root) => [
  buildTemplate(root, "major"),
  buildTemplate(root, "minor"),
]).flat();

/** L2-normalizes a 12-bin chroma vector; returns null for silence/invalid input. */
export function normalizeChroma(chroma: ArrayLike<number>): number[] | null {
  if (chroma.length !== 12) return null;
  let energy = 0;
  for (let index = 0; index < 12; index += 1) {
    const value = chroma[index];
    if (!Number.isFinite(value) || value <= 0) continue;
    energy += value * value;
  }
  if (!(energy > 0)) return null;
  const norm = Math.sqrt(energy);
  return Array.from({ length: 12 }, (_, index) => {
    const value = chroma[index];
    return Number.isFinite(value) && value > 0 ? value / norm : 0;
  });
}

/** Cosine scores for every template (higher is better); empty for silence. */
export function scoreChordTemplates(chroma: ArrayLike<number>): number[] {
  const normalized = normalizeChroma(chroma);
  if (!normalized) return [];
  return CHORD_TEMPLATES.map((template) =>
    template.vector.reduce((sum, value, index) => sum + value * normalized[index], 0)
  );
}

export function matchChord(chroma: ArrayLike<number>): {
  label: string;
  confidence: number;
} {
  const scores = scoreChordTemplates(chroma);
  if (scores.length === 0) return { label: "N.C.", confidence: 0 };
  let bestIndex = 0;
  for (let index = 1; index < scores.length; index += 1) {
    if (scores[index] > scores[bestIndex]) bestIndex = index;
  }
  return {
    label: CHORD_TEMPLATES[bestIndex].label,
    confidence: Math.max(0, Math.min(1, scores[bestIndex])),
  };
}

function emissionProbabilities(scores: number[]): number[] {
  if (scores.length === 0) return [];
  const scaled = scores.map((score) => score * EMISSION_TEMPERATURE);
  const max = Math.max(...scaled);
  const exponentials = scaled.map((score) => Math.exp(score - max));
  const total = exponentials.reduce((sum, value) => sum + value, 0);
  return exponentials.map((value) => value / total);
}

function medianSmoothScores(scores: number[][]): number[][] {
  return scores.map((frame, frameIndex) => {
    const before = scores[frameIndex - 1] ?? frame;
    const after = scores[frameIndex + 1] ?? frame;
    return frame.map((value, state) => {
      const window = [before[state] ?? value, value, after[state] ?? value].sort(
        (left, right) => left - right
      );
      return window[1];
    });
  });
}

/** Viterbi smoothing over chord states with a sticky self-transition prior. */
export function smoothChordLabels(scores: number[][], selfTransition = SELF_TRANSITION): number[] {
  if (scores.length === 0) return [];
  const stateCount = scores[0].length;
  if (stateCount === 0) return [];
  const sticky = Math.max(0, Math.min(1, selfTransition));
  const switchProbability = (1 - sticky) / Math.max(1, stateCount - 1);
  const smoothedScores = medianSmoothScores(scores);

  let previous = emissionProbabilities(smoothedScores[0]);
  const backPointers: Uint8Array[] = [new Uint8Array(stateCount)];

  for (let frame = 1; frame < scores.length; frame += 1) {
    const emissions = emissionProbabilities(smoothedScores[frame]);
    const next = new Array<number>(stateCount).fill(0);
    const pointers = new Uint8Array(stateCount);
    for (let state = 0; state < stateCount; state += 1) {
      let bestPrevious = 0;
      let bestScore = -1;
      for (let previousState = 0; previousState < stateCount; previousState += 1) {
        const transition = previousState === state ? sticky : switchProbability;
        const candidate = previous[previousState] * transition;
        if (candidate > bestScore) {
          bestScore = candidate;
          bestPrevious = previousState;
        }
      }
      next[state] = emissions[state] * bestScore;
      pointers[state] = bestPrevious;
    }
    const total = next.reduce((sum, value) => sum + value, 0);
    previous = total > 0 ? next.map((value) => value / total) : next;
    backPointers.push(pointers);
  }

  let state = 0;
  for (let index = 1; index < previous.length; index += 1) {
    if (previous[index] > previous[state]) state = index;
  }
  const labels = new Array<number>(scores.length).fill(0);
  for (let frame = scores.length - 1; frame >= 0; frame -= 1) {
    labels[frame] = state;
    state = backPointers[frame][state];
  }
  return labels;
}

function mergeShortSegments(segments: ChordSegment[]): ChordSegment[] {
  const merged: ChordSegment[] = [];
  for (const segment of segments) {
    const previous = merged[merged.length - 1];
    if (previous && segment.endMs - segment.startMs < MIN_SEGMENT_MS) {
      previous.endMs = segment.endMs;
      previous.confidence = (previous.confidence + segment.confidence) / 2;
      continue;
    }
    if (previous && previous.label === segment.label) {
      previous.endMs = segment.endMs;
      previous.confidence = (previous.confidence + segment.confidence) / 2;
      continue;
    }
    merged.push({ ...segment });
  }
  if (merged.length > 1 && merged[0].endMs - merged[0].startMs < MIN_SEGMENT_MS) {
    merged[1].startMs = merged[0].startMs;
    merged.shift();
  }
  return merged;
}

/** Converts per-frame state ids into timed, merged chord segments. */
export function mergeChordFrames(
  labels: number[],
  hopSeconds: number,
  frameConfidences: number[] = []
): ChordSegment[] {
  if (labels.length === 0 || !(hopSeconds > 0)) return [];
  const segments: ChordSegment[] = [];
  let startFrame = 0;
  for (let frame = 1; frame <= labels.length; frame += 1) {
    if (frame < labels.length && labels[frame] === labels[startFrame]) continue;
    const label = CHORD_TEMPLATES[labels[startFrame]]?.label ?? "N.C.";
    const confidenceValues = frameConfidences.slice(startFrame, frame);
    const confidence =
      confidenceValues.length > 0
        ? confidenceValues.reduce((sum, value) => sum + value, 0) / confidenceValues.length
        : 0;
    segments.push({
      startMs: Math.round(startFrame * hopSeconds * 1000),
      endMs: Math.round(frame * hopSeconds * 1000),
      label,
      confidence: Math.max(0, Math.min(1, confidence)),
    });
    startFrame = frame;
  }
  return mergeShortSegments(segments);
}

function accumulateChordChroma(
  magnitudes: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
  chroma: number[]
): void {
  for (let bin = 1; bin < magnitudes.length; bin += 1) {
    const magnitude = magnitudes[bin];
    if (!(magnitude > 0)) continue;
    const frequency = (bin * sampleRate) / fftSize;
    if (frequency < MIN_CHORD_FREQUENCY || frequency > MAX_CHORD_FREQUENCY) continue;
    const pitchClass = frequencyToPitchClass(frequency);
    if (pitchClass < 0) continue;
    // Log compression keeps loud bass/lead notes from masking the rest of the chord.
    chroma[pitchClass] += Math.log1p(magnitude);
  }
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value >= 2 && (value & (value - 1)) === 0;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

export function capChordDetectionInput(audioData: ArrayBuffer): ArrayBuffer {
  return audioData.byteLength > MAX_CHORD_DETECTION_BYTES
    ? audioData.slice(0, MAX_CHORD_DETECTION_BYTES)
    : audioData;
}

/**
 * Detects a chord sequence from encoded audio. Returns an empty list when Web
 * Audio is unavailable or no harmonic content is found. Decoding/analysis
 * failures are thrown so the caller can surface a real error.
 */
export async function detectChords(
  audioData: ArrayBuffer,
  signal?: AbortSignal
): Promise<ChordSegment[]> {
  throwIfAborted(signal);
  if (typeof OfflineAudioContext === "undefined") return [];
  const context = new OfflineAudioContext(1, 1, DEFAULT_SAMPLE_RATE);
  const buffer = await context.decodeAudioData(capChordDetectionInput(audioData));
  throwIfAborted(signal);
  const frameCount = Math.min(buffer.length, Math.floor(buffer.sampleRate * MAX_ANALYSIS_SECONDS));
  const fftSize = Math.min(ANALYSIS_FFT_SIZE, 2 ** Math.floor(Math.log2(frameCount)));
  if (!isPowerOfTwo(fftSize)) return [];
  const hopSize = fftSize / 2;
  const channelCount = Math.max(1, Math.min(buffer.numberOfChannels, 2));
  const channels = Array.from({ length: channelCount }, (_, channel) =>
    buffer.getChannelData(channel)
  );

  const scores: number[][] = [];
  const confidences: number[] = [];
  let analysedFrames = 0;
  for (let start = 0; start + fftSize <= frameCount; start += hopSize) {
    throwIfAborted(signal);
    const chroma = new Array<number>(12).fill(0);
    for (const channel of channels) {
      const magnitudes = computeMagnitudeSpectrum(
        channel.subarray(start, start + fftSize),
        fftSize
      );
      accumulateChordChroma(magnitudes, buffer.sampleRate, fftSize, chroma);
    }
    const frameScores = scoreChordTemplates(chroma);
    if (frameScores.length === 0) {
      scores.push(new Array<number>(CHORD_TEMPLATES.length).fill(0));
      confidences.push(0);
    } else {
      scores.push(frameScores);
      confidences.push(Math.max(0, Math.min(1, Math.max(...frameScores))));
    }
    analysedFrames += 1;
    if (analysedFrames % YIELD_EVERY_FRAMES === 0) {
      await yieldToEventLoop();
      throwIfAborted(signal);
    }
  }

  throwIfAborted(signal);
  if (confidences.every((value) => value <= 0)) return [];
  const labels = smoothChordLabels(scores);
  return mergeChordFrames(labels, hopSize / buffer.sampleRate, confidences);
}
