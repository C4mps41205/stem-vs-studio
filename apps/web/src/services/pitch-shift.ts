import processorUrl from "@soundtouchjs/audio-worklet/processor?url";

const MIN_SEMITONES = -12;
const MAX_SEMITONES = 12;

/**
 * Minimal structural views over the Web Audio objects used here. They keep the
 * controller testable with plain fakes while a real AudioContext still satisfies them.
 */
export type PitchSourceConnection = {
  connect: (destination: AudioNode) => AudioNode;
  disconnect: () => void;
};

export type PitchWorkletNode = {
  connect: (destination: AudioNode) => AudioNode;
  disconnect: () => void;
  pitchSemitones: { value: number };
};

export type PitchShiftContext = {
  readonly destination: AudioNode;
  readonly state: AudioContextState;
  createMediaElementSource: (element: HTMLAudioElement) => PitchSourceConnection;
  resume: () => Promise<void>;
  suspend: () => Promise<void>;
  close?: () => Promise<void>;
};

export type PitchShiftDependencies = {
  createContext?: () => PitchShiftContext | null;
  createWorklet?: (context: PitchShiftContext) => Promise<PitchWorkletNode>;
};

const registeredContexts = new WeakSet<object>();

async function loadDefaultWorklet(context: PitchShiftContext): Promise<PitchWorkletNode> {
  const { SoundTouchNode } = await import("@soundtouchjs/audio-worklet");
  const audioContext = context as unknown as AudioContext;
  if (!registeredContexts.has(audioContext)) {
    await SoundTouchNode.register(audioContext, processorUrl);
    registeredContexts.add(audioContext);
  }
  return new SoundTouchNode({ context: audioContext });
}

function createBrowserContext(): PitchShiftContext | null {
  if (typeof AudioContext === "undefined") return null;
  return new AudioContext();
}

function clampSemitones(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(MIN_SEMITONES, Math.min(MAX_SEMITONES, Math.round(value)));
}

/**
 * Routes media element audio through a shared SoundTouch worklet so every music
 * track is pitch shifted by the same amount while keeping its tempo.
 *
 * Graph topology:
 * - offset 0 (bypass): each MediaElementAudioSourceNode -> context.destination.
 * - any other offset: every source -> one shared SoundTouchNode -> destination.
 *
 * Using a single worklet for all tracks mixes them sample-accurately before the
 * time-stretch, so stems cannot drift apart. The metronome is not attached here:
 * it uses its own AudioContext and must keep exact click timing.
 */
export function createPitchShift(dependencies: PitchShiftDependencies = {}) {
  let context: PitchShiftContext | null = null;
  let worklet: PitchWorkletNode | null = null;
  let workletLoading: Promise<PitchWorkletNode | null> | null = null;
  let semitones = 0;
  let routedThroughWorklet = false;
  const sources = new Map<string, PitchSourceConnection>();
  const sourceByElement = new WeakMap<HTMLAudioElement, PitchSourceConnection>();

  function ensureContext(): PitchShiftContext | null {
    if (context) return context;
    context = dependencies.createContext ? dependencies.createContext() : createBrowserContext();
    return context;
  }

  async function ensureWorklet(): Promise<PitchWorkletNode | null> {
    const current = ensureContext();
    if (!current) return null;
    if (worklet) return worklet;
    if (!workletLoading) {
      workletLoading = (async () => {
        try {
          const loader = dependencies.createWorklet ?? loadDefaultWorklet;
          const node = await loader(current);
          node.pitchSemitones.value = semitones;
          node.connect(current.destination);
          worklet = node;
          return node;
        } catch {
          return null;
        } finally {
          workletLoading = null;
        }
      })();
    }
    return workletLoading;
  }

  function connectSource(source: PitchSourceConnection, throughWorklet: boolean): void {
    const current = context;
    if (!current) return;
    source.disconnect();
    if (throughWorklet && worklet) {
      source.connect(worklet as unknown as AudioNode);
    } else {
      source.connect(current.destination);
    }
  }

  async function applyRouting(): Promise<void> {
    if (semitones === 0) {
      routedThroughWorklet = false;
      for (const source of sources.values()) connectSource(source, false);
      return;
    }

    const node = await ensureWorklet();
    if (!node) return;
    if (semitones === 0) {
      routedThroughWorklet = false;
      for (const source of sources.values()) connectSource(source, false);
      return;
    }

    node.pitchSemitones.value = semitones;
    routedThroughWorklet = true;
    for (const source of sources.values()) connectSource(source, true);
  }

  /**
   * Binds a track's audio element to the shared graph. Passing null releases the
   * track. The MediaElementAudioSourceNode is cached per element because a media
   * element can only ever have one source node.
   */
  function attach(trackId: string, element: HTMLAudioElement | null): void {
    const existing = sources.get(trackId);
    if (!element) {
      if (existing) {
        existing.disconnect();
        sources.delete(trackId);
      }
      return;
    }

    const current = ensureContext();
    if (!current) return;

    let source = sourceByElement.get(element);
    if (!source) {
      try {
        source = current.createMediaElementSource(element);
      } catch {
        return;
      }
      sourceByElement.set(element, source);
    }

    const previous = sources.get(trackId);
    if (previous && previous !== source) previous.disconnect();
    sources.set(trackId, source);
    connectSource(source, routedThroughWorklet);
  }

  /** Applies a pitch offset in semitones (clamped to -12..12, 0 = bypass). */
  async function setSemitones(value: number): Promise<void> {
    const next = clampSemitones(value);
    if (next === semitones) {
      if (worklet) worklet.pitchSemitones.value = next;
      return;
    }
    semitones = next;
    if (worklet) worklet.pitchSemitones.value = next;
    await applyRouting();
  }

  /** Resumes the shared context; call from a user gesture to satisfy autoplay policies. */
  async function resume(): Promise<void> {
    const current = ensureContext();
    if (!current || current.state === "running") return;
    try {
      await current.resume();
    } catch {
      /* the browser may still refuse until the next gesture */
    }
  }

  function suspend(): void {
    if (!context || context.state !== "running") return;
    void context.suspend().catch(() => undefined);
  }

  function dispose(): void {
    for (const source of sources.values()) source.disconnect();
    sources.clear();
    worklet?.disconnect();
    worklet = null;
    void context?.close?.().catch(() => undefined);
    context = null;
  }

  return { attach, setSemitones, resume, suspend, dispose };
}

export type PitchShiftController = ReturnType<typeof createPitchShift>;
