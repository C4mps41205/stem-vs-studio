import { describe, expect, it, vi } from "vitest";
import { useTrackChords, type ChordDetector } from "./useTrackChords";
import type { ChordSegment } from "../services/chord-detection";

const blob = new Blob([new Uint8Array([1, 2, 3])]);

function segment(label: string): ChordSegment {
  return { startMs: 0, endMs: 1000, label, confidence: 0.8 };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("useTrackChords", () => {
  it("analyzes a track once and reuses the ready result", async () => {
    const detector = vi.fn(async () => [segment("C")]);
    const chords = useTrackChords({ detector });

    await chords.analyze("track-1", blob);
    expect(chords.stateFor("track-1")).toMatchObject({
      status: "ready",
      segments: [segment("C")],
    });

    await chords.analyze("track-1", blob);
    expect(detector).toHaveBeenCalledTimes(1);
  });

  it("serializes analyses across tracks", async () => {
    const events: string[] = [];
    let releaseFirst: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let call = 0;
    const detector: ChordDetector = async () => {
      call += 1;
      const id = call;
      events.push(`start-${id}`);
      if (id === 1) await firstGate;
      events.push(`end-${id}`);
      return [];
    };
    const chords = useTrackChords({ detector });

    const first = chords.analyze("a", blob);
    const second = chords.analyze("b", blob);
    await tick();
    expect(events).toEqual(["start-1"]);

    releaseFirst();
    await Promise.all([first, second]);
    expect(events).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });

  it("cancels an in-flight analysis and discards its result", async () => {
    let release: (segments: ChordSegment[]) => void = () => undefined;
    const detector = vi.fn(
      () =>
        new Promise<ChordSegment[]>((resolve) => {
          release = resolve;
        })
    );
    const chords = useTrackChords({ detector });

    const pending = chords.analyze("track-1", blob);
    await tick();
    chords.cancel("track-1");
    release([segment("C")]);
    await pending;

    expect(chords.stateFor("track-1")).toMatchObject({ status: "idle", segments: [] });
  });

  it("discards a stale result after a forced re-analysis", async () => {
    const resolvers: Array<(segments: ChordSegment[]) => void> = [];
    const detector = vi.fn(
      () =>
        new Promise<ChordSegment[]>((resolve) => {
          resolvers.push(resolve);
        })
    );
    const chords = useTrackChords({ detector });

    const first = chords.analyze("track-1", blob);
    await tick();
    const second = chords.analyze("track-1", blob, true);
    await tick();

    resolvers[0]([segment("C")]);
    await first;
    await tick();
    resolvers[1]([segment("G")]);
    await second;

    expect(chords.stateFor("track-1").segments).toEqual([segment("G")]);
  });

  it("caps input bytes and passes an abort signal to the detector", async () => {
    let receivedBytes = 0;
    let receivedSignal: AbortSignal | undefined;
    const detector = vi.fn(
      (_audioData: ArrayBuffer, signal?: AbortSignal) =>
        new Promise<ChordSegment[]>((_resolve, reject) => {
          receivedBytes = _audioData.byteLength;
          receivedSignal = signal;
          signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    );
    const chords = useTrackChords({ detector, maxBytes: 2 });

    const pending = chords.analyze("track-1", blob);
    await tick();
    expect(receivedBytes).toBe(2);

    chords.cancel("track-1");
    await pending;
    expect(receivedSignal?.aborted).toBe(true);
    expect(chords.stateFor("track-1")).toMatchObject({
      status: "idle",
      segments: [],
      error: "",
    });
  });

  it("resets all per-track state", async () => {
    const detector = vi.fn(async () => [segment("C")]);
    const chords = useTrackChords({ detector });
    await chords.analyze("track-1", blob);

    chords.reset();
    expect(chords.stateFor("track-1").status).toBe("idle");
  });

  it("reports detector failures and clears state when a track is removed", async () => {
    const detector = vi.fn(async () => {
      throw new Error("decode failed");
    });
    const chords = useTrackChords({ detector });

    await chords.analyze("track-1", blob);
    expect(chords.stateFor("track-1").status).toBe("error");

    chords.remove("track-1");
    expect(chords.stateFor("track-1")).toMatchObject({ status: "idle", segments: [] });
  });
});
