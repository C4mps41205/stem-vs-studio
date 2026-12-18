// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  createPitchShift,
  type PitchShiftContext,
  type PitchSourceConnection,
  type PitchWorkletNode
} from "./pitch-shift";

type FakeSource = PitchSourceConnection & { destination: unknown };

function createFakeSource(): FakeSource {
  const source: FakeSource = {
    destination: null,
    connect(destination: AudioNode) {
      source.destination = destination;
      return destination;
    },
    disconnect() {
      source.destination = null;
    }
  };
  return source;
}

function createFakeContext() {
  const destination = {} as AudioNode;
  const sources: FakeSource[] = [];
  const state = { value: "suspended" as AudioContextState };
  const context: PitchShiftContext = {
    destination,
    get state() {
      return state.value;
    },
    createMediaElementSource: vi.fn(() => {
      const source = createFakeSource();
      sources.push(source);
      return source;
    }),
    resume: vi.fn(async () => {
      state.value = "running";
    }),
    suspend: vi.fn(async () => {
      state.value = "suspended";
    })
  };
  return { context, destination, sources };
}

function createFakeWorklet() {
  const worklet: PitchWorkletNode & { destination: unknown } = {
    destination: null,
    pitchSemitones: { value: 0 },
    connect(destination: AudioNode) {
      worklet.destination = destination;
      return destination;
    },
    disconnect() {
      worklet.destination = null;
    }
  };
  return worklet;
}

function audioElement(): HTMLAudioElement {
  return document.createElement("audio");
}

describe("pitch shift controller", () => {
  it("is inert when Web Audio is unavailable", async () => {
    const shifter = createPitchShift();
    expect(() => shifter.attach("source", audioElement())).not.toThrow();
    await expect(shifter.setSemitones(2)).resolves.toBeUndefined();
    shifter.suspend();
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

  it("resumes and suspends the shared context", async () => {
    const { context } = createFakeContext();
    const shifter = createPitchShift({ createContext: () => context });

    await shifter.resume();
    expect(context.resume).toHaveBeenCalledOnce();
    expect(context.state).toBe("running");

    shifter.suspend();
    expect(context.suspend).toHaveBeenCalledOnce();
  });

  it("clamps the offset to one octave in each direction", async () => {
    const { context } = createFakeContext();
    const worklet = createFakeWorklet();
    const shifter = createPitchShift({
      createContext: () => context,
      createWorklet: async () => worklet
    });

    await shifter.setSemitones(40);
    expect(worklet.pitchSemitones.value).toBe(12);
    await shifter.setSemitones(-40);
    expect(worklet.pitchSemitones.value).toBe(-12);
    await shifter.setSemitones(Number.NaN);
    expect(worklet.pitchSemitones.value).toBe(0);
  });

  it("keeps working when the worklet cannot be loaded", async () => {
    const { context, destination, sources } = createFakeContext();
    const shifter = createPitchShift({
      createContext: () => context,
      createWorklet: async () => {
        throw new Error("worklet failed");
      }
    });
    shifter.attach("source", audioElement());

    await expect(shifter.setSemitones(3)).resolves.toBeUndefined();
    expect(sources[0].destination).toBe(destination);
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
