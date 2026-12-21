import { afterEach, describe, expect, it, vi } from "vitest";
import {
  capChordDetectionInput,
  detectChords,
  matchChord,
  MAX_CHORD_DETECTION_BYTES,
  mergeChordFrames,
  normalizeChroma,
  scoreChordTemplates,
  smoothChordLabels,
} from "./chord-detection";

function chromaFor(pitchClasses: number[]): number[] {
  const chroma = new Array<number>(12).fill(0);
  for (const pitchClass of pitchClasses) chroma[pitchClass] = 1;
  return chroma;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("chord detection math", () => {
  it("normalizes chroma and rejects silence or invalid vectors", () => {
    expect(normalizeChroma([3, 4, ...new Array<number>(10).fill(0)])?.slice(0, 2)).toEqual([
      0.6, 0.8,
    ]);
    expect(normalizeChroma(new Array<number>(12).fill(0))).toBeNull();
    expect(normalizeChroma([1, 2])).toBeNull();
    expect(scoreChordTemplates(new Array<number>(12).fill(0))).toEqual([]);
  });

  it("matches major and minor triads from chroma", () => {
    expect(matchChord(chromaFor([0, 4, 7]))).toMatchObject({ label: "C", confidence: 1 });
    expect(matchChord(chromaFor([9, 0, 4]))).toMatchObject({ label: "Am", confidence: 1 });
    expect(matchChord(chromaFor([2, 5, 9]))).toMatchObject({ label: "Dm" });
    expect(matchChord(new Array<number>(12).fill(0))).toEqual({
      label: "N.C.",
      confidence: 0,
    });
  });

  it("keeps a stable chord through a single noisy frame", () => {
    const cMajor = 0;
    const gMajor = 14;
    const frames = Array.from({ length: 12 }, () => {
      const scores = new Array<number>(24).fill(-1);
      scores[cMajor] = 1;
      return scores;
    });
    frames[5][cMajor] = -0.5;
    frames[5][gMajor] = 1;

    expect(new Set(smoothChordLabels(frames))).toEqual(new Set([cMajor]));
  });

  it("merges equal frames and absorbs very short segments", () => {
    const merged = mergeChordFrames([0, 0, 1, 1, 0], 0.5, [0.9, 0.8, 0.4, 0.5, 0.7]);
    expect(merged.map((segment) => segment.label)).toEqual(["C", "Cm", "C"]);
    expect(merged.map((segment) => [segment.startMs, segment.endMs])).toEqual([
      [0, 1000],
      [1000, 2000],
      [2000, 2500],
    ]);

    const shortSegment = mergeChordFrames([0, 1, 0], 0.1, [0.9, 0.5, 0.8]);
    expect(shortSegment).toHaveLength(1);
    expect(shortSegment[0]).toMatchObject({ label: "C", startMs: 0, endMs: 300 });
  });

  it("caps oversized decoder input", () => {
    const small = new ArrayBuffer(8);
    expect(capChordDetectionInput(small)).toBe(small);
    const large = new ArrayBuffer(MAX_CHORD_DETECTION_BYTES + 1);
    expect(capChordDetectionInput(large).byteLength).toBe(MAX_CHORD_DETECTION_BYTES);
  });

  it("returns an empty sequence when Web Audio is unavailable", async () => {
    vi.stubGlobal("OfflineAudioContext", undefined);
    await expect(detectChords(new ArrayBuffer(8))).resolves.toEqual([]);
  });

  it("stops when the analysis signal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(detectChords(new ArrayBuffer(8), controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("detects a C major chord from decoded audio", async () => {
    class FakeOfflineAudioContext {
      constructor(_channels: number, _length: number, _sampleRate: number) {}
      async decodeAudioData() {
        const sampleRate = 44100;
        const length = sampleRate * 2;
        const data = new Float32Array(length);
        const frequencies = [261.63, 329.63, 392];
        for (let index = 0; index < length; index += 1) {
          data[index] = frequencies.reduce(
            (sum, frequency) =>
              sum + 0.2 * Math.sin((2 * Math.PI * frequency * index) / sampleRate),
            0
          );
        }
        return {
          numberOfChannels: 1,
          length,
          sampleRate,
          getChannelData: () => data,
        };
      }
    }
    vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);

    const chords = await detectChords(new ArrayBuffer(8));
    expect(chords.length).toBeGreaterThan(0);
    expect(chords[0].label).toBe("C");
  });

  it("returns no segments for decoded silence", async () => {
    class SilentOfflineAudioContext {
      constructor(_channels: number, _length: number, _sampleRate: number) {}
      async decodeAudioData() {
        const length = 44100;
        return {
          numberOfChannels: 1,
          length,
          sampleRate: 44100,
          getChannelData: () => new Float32Array(length),
        };
      }
    }
    vi.stubGlobal("OfflineAudioContext", SilentOfflineAudioContext);

    await expect(detectChords(new ArrayBuffer(8))).resolves.toEqual([]);
  });

  it("propagates decoder failures to the caller", async () => {
    class FailingOfflineAudioContext {
      constructor(_channels: number, _length: number, _sampleRate: number) {}
      async decodeAudioData(): Promise<never> {
        throw new Error("decode failed");
      }
    }
    vi.stubGlobal("OfflineAudioContext", FailingOfflineAudioContext);

    await expect(detectChords(new ArrayBuffer(8))).rejects.toThrow("decode failed");
  });
});
