/**
 * Conventional key spellings, chosen by the key signature with the fewest
 * accidentals (e.g. Eb major over D# major, F#m over Gbm). Pitch classes are
 * indexed from C.
 */
const MAJOR_KEY_NAMES = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
const MINOR_KEY_NAMES = [
  "Cm",
  "C#m",
  "Dm",
  "Ebm",
  "Em",
  "Fm",
  "F#m",
  "Gm",
  "G#m",
  "Am",
  "Bbm",
  "Bm",
] as const;

/** Krumhansl-Kessler probe-tone profile for a major key, starting on the tonic. */
export const KRUMHANSL_MAJOR_PROFILE = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
] as const;

/** Krumhansl-Kessler probe-tone profile for a minor key, starting on the tonic. */
export const KRUMHANSL_MINOR_PROFILE = [
  6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
] as const;

/** Lowest frequency considered during key detection (C2). */
export const MIN_KEY_FREQUENCY = 65.41;
/** Highest frequency considered during key detection (C7). */
export const MAX_KEY_FREQUENCY = 2093.0;

const ANALYSIS_FFT_SIZE = 8192;
const ANALYSIS_MAX_SECONDS = 90;
const DEFAULT_SAMPLE_RATE = 44100;
/** Upper bound for the audio handed to decodeAudioData (whole blob would be unbounded). */
export const MAX_KEY_DETECTION_BYTES = 16 * 1024 * 1024;
/** Yield to the event loop every N analysed frames so the UI stays responsive. */
const YIELD_EVERY_FRAMES = 32;

export type DetectedKey = {
  key: string;
  confidence: number;
};

export type KeyMode = "major" | "minor";

export type ParsedKey = {
  pitchClass: number;
  mode: KeyMode;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value >= 2 && (value & (value - 1)) === 0;
}

function average(values: ArrayLike<number>): number {
  let total = 0;
  for (let index = 0; index < values.length; index += 1) total += values[index];
  return values.length > 0 ? total / values.length : 0;
}

/**
 * In-place iterative radix-2 Cooley-Tukey FFT. The array length must be a power of two.
 */
function fftInPlace(real: Float32Array, imaginary: Float32Array): void {
  const size = real.length;
  for (let index = 1, reversed = 0; index < size; index += 1) {
    let bit = size >> 1;
    for (; reversed & bit; bit >>= 1) reversed ^= bit;
    reversed ^= bit;
    if (index < reversed) {
      const realValue = real[index];
      real[index] = real[reversed];
      real[reversed] = realValue;
      const imaginaryValue = imaginary[index];
      imaginary[index] = imaginary[reversed];
      imaginary[reversed] = imaginaryValue;
    }
  }

  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const stepReal = Math.cos(angle);
    const stepImaginary = Math.sin(angle);
    for (let start = 0; start < size; start += length) {
      let twiddleReal = 1;
      let twiddleImaginary = 0;
      for (let offset = 0; offset < length / 2; offset += 1) {
        const evenIndex = start + offset;
        const oddIndex = evenIndex + length / 2;
        const oddReal = real[oddIndex] * twiddleReal - imaginary[oddIndex] * twiddleImaginary;
        const oddImaginary = real[oddIndex] * twiddleImaginary + imaginary[oddIndex] * twiddleReal;
        const evenReal = real[evenIndex];
        const evenImaginary = imaginary[evenIndex];
        real[evenIndex] = evenReal + oddReal;
        imaginary[evenIndex] = evenImaginary + oddImaginary;
        real[oddIndex] = evenReal - oddReal;
        imaginary[oddIndex] = evenImaginary - oddImaginary;
        const nextReal = twiddleReal * stepReal - twiddleImaginary * stepImaginary;
        twiddleImaginary = twiddleReal * stepImaginary + twiddleImaginary * stepReal;
        twiddleReal = nextReal;
      }
    }
  }
}

/**
 * Computes the magnitude spectrum of one windowed frame (Hann window).
 * Returns `fftSize / 2` magnitudes, one per frequency bin.
 */
export function computeMagnitudeSpectrum(
  samples: ArrayLike<number>,
  fftSize: number
): Float32Array {
  if (!isPowerOfTwo(fftSize)) throw new RangeError("fftSize must be a power of two");
  const real = new Float32Array(fftSize);
  const imaginary = new Float32Array(fftSize);
  const length = Math.min(samples.length, fftSize);
  for (let index = 0; index < length; index += 1) {
    // The Hann window always spans the FFT size, even when fewer samples are supplied.
    const window = fftSize > 1 ? 0.5 * (1 - Math.cos((2 * Math.PI * index) / (fftSize - 1))) : 1;
    real[index] = samples[index] * window;
  }
  fftInPlace(real, imaginary);
  const magnitudes = new Float32Array(fftSize / 2);
  for (let bin = 0; bin < magnitudes.length; bin += 1) {
    magnitudes[bin] = Math.hypot(real[bin], imaginary[bin]);
  }
  return magnitudes;
}

/** Maps a frequency to a pitch class (0 = C ... 11 = B), or -1 for invalid input. */
export function frequencyToPitchClass(frequency: number): number {
  if (!Number.isFinite(frequency) || frequency <= 0) return -1;
  const midi = 69 + 12 * Math.log2(frequency / 440);
  return ((Math.round(midi) % 12) + 12) % 12;
}

/**
 * Accumulates a 12-bin chroma vector from FFT magnitudes. Each bin is mapped to its
 * nearest pitch class using the bin frequency; bins outside the audible key range are
 * ignored. Returns the updated chroma vector.
 */
export function accumulateChroma(
  magnitudes: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
  chroma: number[] = new Array<number>(12).fill(0)
): number[] {
  if (!(sampleRate > 0) || !(fftSize > 0)) return chroma;
  for (let bin = 1; bin < magnitudes.length; bin += 1) {
    const magnitude = magnitudes[bin];
    if (!(magnitude > 0)) continue;
    const frequency = (bin * sampleRate) / fftSize;
    if (frequency < MIN_KEY_FREQUENCY || frequency > MAX_KEY_FREQUENCY) continue;
    const pitchClass = frequencyToPitchClass(frequency);
    if (pitchClass < 0) continue;
    chroma[pitchClass] += magnitude;
  }
  return chroma;
}

/** Pearson correlation between a chroma vector and a key profile (both length 12). */
export function correlateProfiles(chroma: ArrayLike<number>, profile: ArrayLike<number>): number {
  if (chroma.length !== profile.length || chroma.length === 0) return 0;
  const chromaMean = average(chroma);
  const profileMean = average(profile);
  let covariance = 0;
  let chromaVariance = 0;
  let profileVariance = 0;
  for (let index = 0; index < chroma.length; index += 1) {
    const chromaDelta = chroma[index] - chromaMean;
    const profileDelta = profile[index] - profileMean;
    covariance += chromaDelta * profileDelta;
    chromaVariance += chromaDelta * chromaDelta;
    profileVariance += profileDelta * profileDelta;
  }
  if (chromaVariance <= 0 || profileVariance <= 0) return 0;
  return covariance / Math.sqrt(chromaVariance * profileVariance);
}

/** Builds a pitch-class name such as "C", "Bb" or "F#m" using conventional spelling. */
export function keyName(pitchClass: number, mode: KeyMode): string {
  const normalized = ((Math.round(pitchClass) % 12) + 12) % 12;
  return mode === "minor" ? MINOR_KEY_NAMES[normalized] : MAJOR_KEY_NAMES[normalized];
}

/** Rotates a key profile so index 0 is the candidate tonic. */
function rotatedProfile(profile: ArrayLike<number>, tonic: number): number[] {
  const rotated = new Array<number>(12);
  for (let index = 0; index < 12; index += 1) {
    rotated[index] = profile[(index - tonic + 12) % 12];
  }
  return rotated;
}

/**
 * Compares the chroma vector against all 24 major/minor rotations of the
 * Krumhansl-Kessler profiles and returns the best match.
 */
export function detectKeyFromChroma(chroma: ArrayLike<number>): DetectedKey | null {
  if (chroma.length !== 12) return null;
  let total = 0;
  for (let index = 0; index < 12; index += 1) total += chroma[index];
  if (!(total > 0)) return null;

  let best: { key: string; score: number } | null = null;
  for (let tonic = 0; tonic < 12; tonic += 1) {
    const majorScore = correlateProfiles(chroma, rotatedProfile(KRUMHANSL_MAJOR_PROFILE, tonic));
    if (!best || majorScore > best.score)
      best = { key: keyName(tonic, "major"), score: majorScore };
    const minorScore = correlateProfiles(chroma, rotatedProfile(KRUMHANSL_MINOR_PROFILE, tonic));
    if (!best || minorScore > best.score)
      best = { key: keyName(tonic, "minor"), score: minorScore };
  }

  if (!best) return null;
  return { key: best.key, confidence: clamp(best.score, 0, 1) };
}

/** Parses a key label such as "C", "F#" or "F#m". */
export function parseKeyName(key: string): ParsedKey | null {
  const match = /^([A-G])(#|b)?(m?)$/.exec(key.trim());
  if (!match) return null;
  const natural: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pitchClass = natural[match[1]];
  if (match[2] === "#") pitchClass += 1;
  if (match[2] === "b") pitchClass -= 1;
  return {
    pitchClass: ((pitchClass % 12) + 12) % 12,
    mode: match[3] === "m" ? "minor" : "major",
  };
}

/** Transposes a key label by a number of semitones, preserving the mode. */
export function transposeKey(key: string, semitones: number): string {
  const parsed = parseKeyName(key);
  if (!parsed || !Number.isFinite(semitones)) return key;
  const pitchClass = (((parsed.pitchClass + Math.round(semitones)) % 12) + 12) % 12;
  return keyName(pitchClass, parsed.mode);
}

/**
 * Formats the transport key label: the sounding key plus the applied transpose,
 * e.g. "D" at offset 0 or "E (+2)" after transposing D up two semitones. An
 * unknown key falls back to C (the detection fallback) without inventing flats.
 */
export function formatKeyLabel(originalKey: string | null | undefined, semitones: number): string {
  const offset = Number.isFinite(semitones) ? Math.round(semitones) : 0;
  const key = (originalKey ?? "").trim();
  if (!key) return offset === 0 ? "C" : `C (${offset > 0 ? "+" : ""}${offset})`;
  const soundingKey = transposeKey(key, offset);
  if (offset === 0) return soundingKey;
  return `${soundingKey} (${offset > 0 ? "+" : ""}${offset})`;
}

/** Caps the buffer handed to the decoder so a huge upload cannot exhaust memory. */
export function capKeyDetectionInput(audioData: ArrayBuffer): ArrayBuffer {
  return audioData.byteLength > MAX_KEY_DETECTION_BYTES
    ? audioData.slice(0, MAX_KEY_DETECTION_BYTES)
    : audioData;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Decodes audio data with an OfflineAudioContext and estimates the key from the
 * accumulated chroma. Returns the C fallback (confidence 0) when Web Audio is
 * unavailable or the data cannot be decoded.
 */
export async function detectKey(audioData: ArrayBuffer): Promise<DetectedKey> {
  const fallback: DetectedKey = { key: "C", confidence: 0 };
  if (typeof OfflineAudioContext === "undefined") return fallback;

  try {
    const context = new OfflineAudioContext(1, 1, DEFAULT_SAMPLE_RATE);
    // decodeAudioData consumes (detaches) the buffer, which is expected for a one-shot analysis.
    const buffer = await context.decodeAudioData(capKeyDetectionInput(audioData));
    const channelCount = Math.max(1, Math.min(buffer.numberOfChannels, 2));
    const frameCount = Math.min(
      buffer.length,
      Math.floor(buffer.sampleRate * ANALYSIS_MAX_SECONDS)
    );
    const fftSize = Math.min(ANALYSIS_FFT_SIZE, 2 ** Math.floor(Math.log2(frameCount)));
    if (!isPowerOfTwo(fftSize)) return fallback;

    // Analyze channels independently so out-of-phase notes do not cancel in a mono sum.
    const channels = Array.from({ length: channelCount }, (_, channel) =>
      buffer.getChannelData(channel)
    );

    const chroma = new Array<number>(12).fill(0);
    let analysedFrames = 0;
    for (let start = 0; start + fftSize <= frameCount; start += fftSize) {
      for (const channel of channels) {
        const magnitudes = computeMagnitudeSpectrum(
          channel.subarray(start, start + fftSize),
          fftSize
        );
        accumulateChroma(magnitudes, buffer.sampleRate, fftSize, chroma);
      }
      analysedFrames += 1;
      if (analysedFrames % YIELD_EVERY_FRAMES === 0) await yieldToEventLoop();
    }
    return detectKeyFromChroma(chroma) ?? fallback;
  } catch {
    return fallback;
  }
}
