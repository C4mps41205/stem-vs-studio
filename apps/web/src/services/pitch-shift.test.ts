// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  compensateAudibleTime,
  createPitchShift,
  framesToLatencySeconds,
  MAX_COMPENSATION_SECONDS,
  type PitchPannerNode,
  type PitchShiftContext,
  type PitchSourceConnection,
  type PitchWorkletNode,
} from "./pitch-shift";

type FakeSource = PitchSourceConnection & { destination: unknown };
type FakePanner = PitchPannerNode & { destination: unknown };

function createFakeSource(): FakeSource {
  const source: FakeSource = {
    destination: null,
    connect(destination: AudioNode) {
      source.destination = destination;
      return destination;
    },
    disconnect() {
      source.destination = null;
    },
  };
  return source;
}

function createFakePanner(): FakePanner {
  const panner: FakePanner = {
    destination: null,
    pan: { value: 0 },
    connect(destination: AudioNode) {
      panner.destination = destination;
      return destination;
    },
    disconnect() {
      panner.destination = null;
    },
  };
  return panner;
}

function createFakeContext() {
  const destination = {} as AudioNode;
  const sources: FakeSource[] = [];
  const panners: FakePanner[] = [];
  const state = { value: "suspended" as AudioContextState };
  const context: PitchShiftContext = {
    destination,
    sampleRate: 44100,
    get state() {
      return state.value;
    },
    createMediaElementSource: vi.fn(() => {
      const source = createFakeSource();
      sources.push(source);
      return source;
    }),
    createStereoPanner: vi.fn(() => {
      const panner = createFakePanner();
      panners.push(panner);
      return panner;
    }),
    resume: vi.fn(async () => {
      state.value = "running";
    }),
    suspend: vi.fn(async () => {
      state.value = "suspended";
    }),
  };
  return { context, destination, panners, sources };
}

function createFakeWorklet() {
  const worklet: PitchWorkletNode & {
    destination: unknown;
    metrics: { framesBuffered: number } | null;
  } = {
    destination: null,
    metrics: null,
    pitchSemitones: { value: 0 },
    connect(destination: AudioNode) {
      worklet.destination = destination;
      return destination;
    },
    disconnect() {
      worklet.destination = null;
    },
  };
  return worklet;
}

function audioElement(): HTMLAudioElement {
  return document.createElement("audio");
}

describe("pitch latency math", () => {
  it("converts buffered output frames to seconds and clamps the estimate", () => {
    expect(framesToLatencySeconds(0, 44100)).toBe(0);
    expect(framesToLatencySeconds(4410, 44100)).toBeCloseTo(0.1, 6);
    expect(framesToLatencySeconds(44100, 44100)).toBe(MAX_COMPENSATION_SECONDS);
    expect(framesToLatencySeconds(100, 0)).toBe(0);
    expect(framesToLatencySeconds(Number.NaN, 44100)).toBe(0);
    expect(framesToLatencySeconds(100, Number.NaN)).toBe(0);
  });

  it("maps the media clock to the audible position without going negative", () => {
    expect(compensateAudibleTime(10, 0.1)).toBeCloseTo(9.9, 6);
    expect(compensateAudibleTime(0.05, 0.1)).toBe(0);
    expect(compensateAudibleTime(10, 0)).toBe(10);
    expect(compensateAudibleTime(10, -1)).toBe(10);
    expect(compensateAudibleTime(Number.NaN, 0.1)).toBe(0);
  });
});

describe("pitch shift controller", () => {
  it("is inert when Web Audio is unavailable", async () => {
    const shifter = createPitchShift();
    expect(() => shifter.attach("source", audioElement())).not.toThrow();
    await expect(shifter.setSemitones(2)).resolves.toBeUndefined();
    expect(shifter.latencySeconds()).toBe(0);
    await shifter.suspend();
    shifter.dispose();
  });

  it("routes media elements directly to the destination at offset 0", () => {
    const { context, destination, sources } = createFakeContext();
    const shifter = createPitchShift({ createContext: () => context });
    shifter.attach("source", audioElement());
    expect(sources).toHaveLength(1);
    expect(sources[0].destination).toBe(destination);
  });

  it("routes through the worklet when shifted and back to bypass at 0", async () => {
    const { context, destination, sources } = createFakeContext();
    const worklet = createFakeWorklet();
    const createWorklet = vi.fn(async () => worklet);
    const shifter = createPitchShift({ createContext: () => context, createWorklet });
    shifter.attach("source", audioElement());

    await shifter.setSemitones(2);
    expect(createWorklet).toHaveBeenCalledOnce();
    expect(worklet.destination).toBe(destination);
    expect(worklet.pitchSemitones.value).toBe(2);
    expect(sources[0].destination).toBe(worklet);

    await shifter.setSemitones(0);
    expect(sources[0].destination).toBe(destination);
  });

  it("inserts and removes a stereo panner while preserving the worklet route", async () => {
    const { context, destination, panners, sources } = createFakeContext();
    const worklet = createFakeWorklet();
    const shifter = createPitchShift({
      createContext: () => context,
      createWorklet: async () => worklet,
    });
    shifter.attach("vocals", audioElement());

    shifter.setPan("vocals", -0.5);
    expect(panners).toHaveLength(1);
    expect(panners[0].pan.value).toBe(-0.5);
    expect(sources[0].destination).toBe(panners[0]);
    expect(panners[0].destination).toBe(destination);

    await shifter.setSemitones(2);
    expect(panners[0].destination).toBe(worklet);

    shifter.setPan("vocals", 1.5);
    expect(panners[0].pan.value).toBe(1);

    shifter.setPan("vocals", 0);
    expect(panners[0].destination).toBeNull();
    expect(sources[0].destination).toBe(worklet);
  });

  it("adds pan after the worklet is already active", async () => {
    const { context, panners, sources } = createFakeContext();
    const worklet = createFakeWorklet();
    const shifter = createPitchShift({
      createContext: () => context,
      createWorklet: async () => worklet,
    });
    shifter.attach("vocals", audioElement());

    await shifter.setSemitones(2);
    expect(sources[0].destination).toBe(worklet);

    shifter.setPan("vocals", -0.5);
    expect(sources[0].destination).toBe(panners[0]);
    expect(panners[0].destination).toBe(worklet);
  });

  it("keeps audio routed when StereoPanner is unavailable", () => {
    const { context, sources } = createFakeContext();
    delete context.createStereoPanner;
    const shifter = createPitchShift({ createContext: () => context });
    shifter.attach("vocals", audioElement());

    expect(() => shifter.setPan("vocals", 0.5)).not.toThrow();
    expect(sources[0].destination).toBe(context.destination);
  });

  it("applies a stored pan when the track attaches later", () => {
    const { context, panners, sources } = createFakeContext();
    const shifter = createPitchShift({ createContext: () => context });

    shifter.setPan("vocals", 0.75);
    shifter.attach("vocals", audioElement());

    expect(panners).toHaveLength(1);
    expect(panners[0].pan.value).toBe(0.75);
    expect(sources[0].destination).toBe(panners[0]);
  });

  it("applies the same offset to every track through one shared worklet", async () => {
    const { context, sources } = createFakeContext();
    const worklet = createFakeWorklet();
    const createWorklet = vi.fn(async () => worklet);
    const shifter = createPitchShift({ createContext: () => context, createWorklet });
    shifter.attach("source", audioElement());
    shifter.attach("vocals", audioElement());

    await shifter.setSemitones(-3);
    expect(createWorklet).toHaveBeenCalledOnce();
    expect(worklet.pitchSemitones.value).toBe(-3);
    expect(sources[0].destination).toBe(worklet);
    expect(sources[1].destination).toBe(worklet);

    shifter.attach("drums", audioElement());
    expect(sources[2].destination).toBe(worklet);
  });

  it("caches the media element source per element and releases tracks on detach", () => {
    const { context, sources } = createFakeContext();
    const shifter = createPitchShift({ createContext: () => context });
    const element = audioElement();

    shifter.attach("source", element);
    shifter.attach("source", null);
    expect(sources[0].destination).toBeNull();
    shifter.attach("source", element);

    expect(context.createMediaElementSource).toHaveBeenCalledOnce();
    expect(sources).toHaveLength(1);
    expect(sources[0].destination).toBe(context.destination);
  });

  it("resumes and deterministically suspends the shared context", async () => {
    const { context } = createFakeContext();
    const shifter = createPitchShift({ createContext: () => context });

    await shifter.resume();
    expect(context.resume).toHaveBeenCalledOnce();
    expect(context.state).toBe("running");

    await Promise.all([shifter.suspend(), shifter.suspend()]);
    expect(context.suspend).toHaveBeenCalledOnce();
    expect(context.state).toBe("suspended");
  });

  it("clamps the offset to one octave in each direction", async () => {
    const { context } = createFakeContext();
    const worklet = createFakeWorklet();
    const shifter = createPitchShift({
      createContext: () => context,
      createWorklet: async () => worklet,
    });

    await shifter.setSemitones(40);
    expect(worklet.pitchSemitones.value).toBe(12);
    await shifter.setSemitones(-40);
    expect(worklet.pitchSemitones.value).toBe(-12);
    await shifter.setSemitones(Number.NaN);
    expect(worklet.pitchSemitones.value).toBe(0);
  });

  it("reports worklet latency from the processor metrics only while routed", async () => {
    const { context } = createFakeContext();
    const worklet = createFakeWorklet();
    worklet.metrics = { framesBuffered: 4410 };
    const shifter = createPitchShift({
      createContext: () => context,
      createWorklet: async () => worklet,
    });
    shifter.attach("source", audioElement());

    expect(shifter.latencySeconds()).toBe(0);
    await shifter.setSemitones(2);
    expect(shifter.latencySeconds()).toBeCloseTo(0.1, 6);
    await shifter.setSemitones(0);
    expect(shifter.latencySeconds()).toBe(0);
  });

  it("keeps working when the worklet cannot be loaded and reports the failure", async () => {
    const { context, destination, sources } = createFakeContext();
    const onWorkletError = vi.fn();
    const shifter = createPitchShift({
      createContext: () => context,
      createWorklet: async () => {
        throw new Error("worklet failed");
      },
      onWorkletError,
    });
    shifter.attach("source", audioElement());

    await expect(shifter.setSemitones(3)).resolves.toBeUndefined();
    expect(sources[0].destination).toBe(destination);
    expect(onWorkletError).toHaveBeenCalledOnce();
  });

  it("retries the worklet load when the same semitone is selected again", async () => {
    const { context, sources } = createFakeContext();
    const worklet = createFakeWorklet();
    const createWorklet = vi
      .fn<() => Promise<PitchWorkletNode>>()
      .mockRejectedValueOnce(new Error("worklet failed"))
      .mockResolvedValueOnce(worklet);
    const shifter = createPitchShift({ createContext: () => context, createWorklet });
    shifter.attach("source", audioElement());

    await shifter.setSemitones(3);
    expect(createWorklet).toHaveBeenCalledTimes(1);
    expect(sources[0].destination).toBe(context.destination);

    await shifter.setSemitones(3);
    expect(createWorklet).toHaveBeenCalledTimes(2);
    expect(sources[0].destination).toBe(worklet);
  });

  it("drops an in-flight worklet load after dispose", async () => {
    const { context, sources } = createFakeContext();
    const worklet = createFakeWorklet();
    let resolveWorklet: (node: PitchWorkletNode) => void = () => undefined;
    const createWorklet = vi.fn(
      () =>
        new Promise<PitchWorkletNode>((resolve) => {
          resolveWorklet = resolve;
        })
    );
    const close = vi.fn(async () => undefined);
    const shifter = createPitchShift({
      createContext: () => ({ ...context, close }),
      createWorklet,
    });
    shifter.attach("source", audioElement());

    const loading = shifter.setSemitones(4);
    shifter.dispose();
    resolveWorklet(worklet);
    await loading;

    expect(worklet.destination).toBeNull();
    expect(sources[0].destination).toBeNull();
    expect(close).toHaveBeenCalledOnce();
  });

  it("releases sources and closes the context on dispose", () => {
    const close = vi.fn(async () => undefined);
    const { context, sources } = createFakeContext();
    const shifter = createPitchShift({ createContext: () => ({ ...context, close }) });
    shifter.attach("source", audioElement());

    shifter.dispose();
    expect(sources[0].destination).toBeNull();
    expect(close).toHaveBeenCalledOnce();
  });
});
