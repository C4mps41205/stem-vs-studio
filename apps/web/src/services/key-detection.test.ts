import { afterEach, describe, expect, it, vi } from "vitest";
import {
  accumulateChroma,
  capKeyDetectionInput,
  computeMagnitudeSpectrum,
  correlateProfiles,
  detectKey,
  detectKeyFromChroma,
  formatKeyLabel,
  frequencyToPitchClass,
  keyName,
  KRUMHANSL_MAJOR_PROFILE,
  MAX_KEY_DETECTION_BYTES,
  parseKeyName,
  transposeKey,
} from "./key-detection";

const SAMPLE_RATE = 44100;
const FFT_SIZE = 8192;

function spectrumWithTones(frequencies: number[]): Float32Array {
  const magnitudes = new Float32Array(FFT_SIZE / 2);
  for (const frequency of frequencies) {
    const bin = Math.round((frequency * FFT_SIZE) / SAMPLE_RATE);
    if (bin > 0 && bin < magnitudes.length) magnitudes[bin] = 1;
  }
  return magnitudes;
}

function chromaForTones(frequencies: number[]): number[] {
  return accumulateChroma(spectrumWithTones(frequencies), SAMPLE_RATE, FFT_SIZE);
}

describe("key detection math", () => {
  it("maps frequencies to pitch classes", () => {
    expect(frequencyToPitchClass(440)).toBe(9); // A
    expect(frequencyToPitchClass(261.63)).toBe(0); // C
    expect(frequencyToPitchClass(0)).toBe(-1);
    expect(frequencyToPitchClass(Number.NaN)).toBe(-1);
  });

  it("accumulates chroma from FFT magnitudes by bin frequency", () => {
    const chroma = chromaForTones([261.63, 329.63, 392]);
    expect(chroma[0]).toBeGreaterThan(0); // C
    expect(chroma[4]).toBeGreaterThan(0); // E
    expect(chroma[7]).toBeGreaterThan(0); // G
    expect(chroma[1]).toBe(0); // C#
  });

  it("ignores bins outside the key-detection frequency range", () => {
    const chroma = chromaForTones([30, 5000]);
    expect(chroma.every((value) => value === 0)).toBe(true);
  });

  it("computes the magnitude spectrum with a working FFT", () => {
    const samples = new Float32Array(FFT_SIZE);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.sin((2 * Math.PI * 261.63 * index) / SAMPLE_RATE);
    }
    const magnitudes = computeMagnitudeSpectrum(samples, FFT_SIZE);
    const expectedBin = Math.round((261.63 * FFT_SIZE) / SAMPLE_RATE);
    let peakBin = 1;
    for (let bin = 1; bin < magnitudes.length; bin += 1) {
      if (magnitudes[bin] > magnitudes[peakBin]) peakBin = bin;
    }
    expect(Math.abs(peakBin - expectedBin)).toBeLessThanOrEqual(1);
  });

  it("rejects non power-of-two FFT sizes", () => {
    expect(() => computeMagnitudeSpectrum(new Float32Array(8), 1000)).toThrow(RangeError);
  });

  it("correlates a chroma vector with itself perfectly", () => {
    const chroma = chromaForTones([261.63, 329.63, 392]);
    expect(correlateProfiles(chroma, chroma)).toBeCloseTo(1, 6);
    expect(correlateProfiles(chroma, KRUMHANSL_MAJOR_PROFILE)).toBeLessThan(1);
  });

  it("detects a C major triad as C", () => {
    const result = detectKeyFromChroma(chromaForTones([261.63, 329.63, 392]));
    expect(result?.key).toBe("C");
    expect(result?.confidence).toBeGreaterThan(0);
  });

  it("detects an A minor triad as Am", () => {
    const result = detectKeyFromChroma(chromaForTones([440, 261.63, 329.63]));
    expect(result?.key).toBe("Am");
    expect(result?.confidence).toBeGreaterThan(0);
  });

  it("returns null for silence", () => {
    expect(detectKeyFromChroma(new Array<number>(12).fill(0))).toBeNull();
    expect(detectKeyFromChroma([])).toBeNull();
  });

  it("names keys and parses them back", () => {
    expect(keyName(0, "major")).toBe("C");
    expect(keyName(6, "minor")).toBe("F#m");
    expect(keyName(13, "major")).toBe("Db");
    expect(parseKeyName("F#m")).toEqual({ pitchClass: 6, mode: "minor" });
    expect(parseKeyName("Bb")).toEqual({ pitchClass: 10, mode: "major" });
    expect(parseKeyName("H")).toBeNull();
  });

  it("uses conventional flat spellings where the key signature is simpler", () => {
    expect(keyName(1, "major")).toBe("Db");
    expect(keyName(3, "major")).toBe("Eb");
    expect(keyName(8, "major")).toBe("Ab");
    expect(keyName(10, "major")).toBe("Bb");
    expect(keyName(1, "minor")).toBe("C#m");
    expect(keyName(3, "minor")).toBe("Ebm");
    expect(keyName(8, "minor")).toBe("G#m");
    expect(keyName(10, "minor")).toBe("Bbm");
  });

  it("transposes key labels and formats the transport label", () => {
    expect(transposeKey("D", 2)).toBe("E");
    expect(transposeKey("Am", 3)).toBe("Cm");
    expect(transposeKey("C", -1)).toBe("B");
    expect(transposeKey("Bb", 2)).toBe("C");
    expect(transposeKey("unknown", 2)).toBe("unknown");
    expect(formatKeyLabel("D", 0)).toBe("D");
    expect(formatKeyLabel("C", 2)).toBe("D (+2)");
    expect(formatKeyLabel("D", -1)).toBe("Db (-1)");
    expect(formatKeyLabel(null, 0)).toBe("C");
    expect(formatKeyLabel("", 2)).toBe("C (+2)");
  });

  it("caps the audio buffer handed to the decoder", () => {
    const small = new ArrayBuffer(16);
    expect(capKeyDetectionInput(small)).toBe(small);
    const large = new ArrayBuffer(MAX_KEY_DETECTION_BYTES + 1024);
    expect(capKeyDetectionInput(large).byteLength).toBe(MAX_KEY_DETECTION_BYTES);
  });

  it("falls back to C when Web Audio is unavailable", async () => {
    await expect(detectKey(new ArrayBuffer(8))).resolves.toEqual({ key: "C", confidence: 0 });
  });

  describe("with a stubbed OfflineAudioContext", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("decodes audio data and detects the key end to end", async () => {
      const length = SAMPLE_RATE;
      const samples = new Float32Array(length);
      for (let index = 0; index < length; index += 1) {
        const time = index / SAMPLE_RATE;
        samples[index] =
          0.3 *
          (Math.sin(2 * Math.PI * 261.63 * time) +
            Math.sin(2 * Math.PI * 329.63 * time) +
            Math.sin(2 * Math.PI * 392 * time));
      }

      class FakeOfflineAudioContext {
        constructor(_channels: number, _length: number, _sampleRate: number) {}
        async decodeAudioData(_data: ArrayBuffer) {
          return {
            sampleRate: SAMPLE_RATE,
            length,
            numberOfChannels: 1,
            getChannelData: () => samples,
          };
        }
      }

      vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
      const result = await detectKey(new ArrayBuffer(16));
      expect(result.key).toBe("C");
      expect(result.confidence).toBeGreaterThan(0);
    });

    it("preserves key notes that cancel when stereo audio is downmixed", async () => {
      const length = SAMPLE_RATE;
      const left = new Float32Array(length);
      const right = new Float32Array(length);
      for (let index = 0; index < length; index += 1) {
        const time = index / SAMPLE_RATE;
        const a = 0.3 * Math.sin(2 * Math.PI * 440 * time);
        const c = 0.3 * Math.sin(2 * Math.PI * 261.63 * time);
        const e = 0.3 * Math.sin(2 * Math.PI * 329.63 * time);
        left[index] = a + c + e;
        right[index] = a - c + e;
      }

      class StereoOfflineAudioContext {
        constructor(_channels: number, _length: number, _sampleRate: number) {}
        async decodeAudioData(_data: ArrayBuffer) {
          return {
            sampleRate: SAMPLE_RATE,
            length,
            numberOfChannels: 2,
            getChannelData: (channel: number) => (channel === 0 ? left : right),
          };
        }
      }

      vi.stubGlobal("OfflineAudioContext", StereoOfflineAudioContext);
      const result = await detectKey(new ArrayBuffer(16));
      expect(result.key).toBe("Am");
    });

    it("falls back to C when decoding fails", async () => {
      class FailingOfflineAudioContext {
        constructor(_channels: number, _length: number, _sampleRate: number) {}
        async decodeAudioData(_data: ArrayBuffer): Promise<never> {
          throw new Error("decode failed");
        }
      }
      vi.stubGlobal("OfflineAudioContext", FailingOfflineAudioContext);
      await expect(detectKey(new ArrayBuffer(8))).resolves.toEqual({ key: "C", confidence: 0 });
    });
  });
});
