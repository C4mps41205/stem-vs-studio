import processorUrl from "@soundtouchjs/audio-worklet/processor?url";

export const MIN_SEMITONES = -12;
export const MAX_SEMITONES = 12;

/**
 * Upper bound for the latency compensation. A corrupted metrics value must not
 * be able to push the click track or the playhead far away from the music.
 */
export const MAX_COMPENSATION_SECONDS = 0.5;

/**
 * Minimal structural views over the Web Audio objects used here. They keep the
 * controller testable with plain fakes while a real AudioContext still satisfies them.
 */
export type PitchSourceConnection = {
  connect: (destination: AudioNode) => AudioNode;
  disconnect: () => void;
};

export type PitchPannerNode = {
  pan: { value: number };
  connect: (destination: AudioNode) => AudioNode;
  disconnect: () => void;
};

export type PitchWorkletMetrics = {
  /** Frames available in the processor's output buffer at the last render block. */
  framesBuffered: number;
};

export type PitchWorkletNode = {
  connect: (destination: AudioNode) => AudioNode;
  disconnect: () => void;
  pitchSemitones: { value: number };
  metrics?: PitchWorkletMetrics | null;
};

export type PitchShiftContext = {
  readonly destination: AudioNode;
  readonly state: AudioContextState;
  readonly sampleRate?: number;
  createMediaElementSource: (element: HTMLAudioElement) => PitchSourceConnection;
  /** Optional so existing fakes and browsers without StereoPanner keep working. */
  createStereoPanner?: () => PitchPannerNode;
  resume: () => Promise<void>;
  suspend: () => Promise<void>;
  close?: () => Promise<void>;
};

export type PitchShiftDependencies = {
  createContext?: () => PitchShiftContext | null;
  createWorklet?: (context: PitchShiftContext) => Promise<PitchWorkletNode>;
  /** Called when the SoundTouch worklet cannot be loaded (unsupported browser, asset failure). */
  onWorkletError?: (error: unknown) => void;
  /** Called when a previously failed worklet load finally succeeds. */
  onWorkletReady?: () => void;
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
  try {
    return new AudioContext();
  } catch {
    return null;
  }
}

function clampSemitones(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(MIN_SEMITONES, Math.min(MAX_SEMITONES, Math.round(value)));
}

/**
 * Converts the worklet's buffered output frames to a latency estimate in seconds.
 *
 * The processor reports `framesBuffered` (frames sitting in its output buffer)
 * once per 100 render blocks. In steady state that backlog is the audio that has
 * been processed ahead of what the listener hears, so frames / sampleRate is a
 * measurable lower bound on the audible delay.
 */
export function framesToLatencySeconds(framesBuffered: number, sampleRate: number): number {
  if (!Number.isFinite(framesBuffered) || framesBuffered <= 0) return 0;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  return Math.min(MAX_COMPENSATION_SECONDS, framesBuffered / sampleRate);
}

/**
 * Maps the media element clock to the position the listener currently hears.
 * The element clock runs ahead of the audible music by the worklet latency.
 */
export function compensateAudibleTime(sourceTime: number, latencySeconds: number): number {
  if (!Number.isFinite(sourceTime)) return 0;
  const latency = Number.isFinite(latencySeconds) && latencySeconds > 0 ? latencySeconds : 0;
  return Math.max(0, sourceTime - latency);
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
 * it uses its own AudioContext and receives the reported latency so its clicks
 * can be delayed to match the audible music.
 */
export function createPitchShift(dependencies: PitchShiftDependencies = {}) {
  let context: PitchShiftContext | null = null;
  let worklet: PitchWorkletNode | null = null;
  let workletLoading: Promise<PitchWorkletNode | null> | null = null;
  let generation = 0;
  let semitones = 0;
  let routedThroughWorklet = false;
  let resumePending: Promise<void> | null = null;
  let suspendPending: Promise<void> | null = null;
  const sources = new Map<string, PitchSourceConnection>();
  const sourceByElement = new WeakMap<HTMLAudioElement, PitchSourceConnection>();
  const panners = new Map<string, PitchPannerNode>();
  const panValues = new Map<string, number>();

  function ensureContext(): PitchShiftContext | null {
    if (context) return context;
    context = dependencies.createContext ? dependencies.createContext() : createBrowserContext();
    return context;
  }

  async function ensureWorklet(): Promise<PitchWorkletNode | null> {
    const current = ensureContext();
    if (!current) {
      dependencies.onWorkletError?.(new Error("Web Audio is unavailable."));
      return null;
    }
    if (worklet) return worklet;
    if (!workletLoading) {
      const loadGeneration = generation;
      workletLoading = (async () => {
        try {
          const loader = dependencies.createWorklet ?? loadDefaultWorklet;
          const node = await loader(current);
          // dispose() bumped the generation while the module was loading: the
          // context may be closed, so drop the node instead of binding it.
          if (loadGeneration !== generation) {
            node.disconnect();
            return null;
          }
          node.pitchSemitones.value = semitones;
          node.connect(current.destination);
          worklet = node;
          dependencies.onWorkletReady?.();
          return node;
        } catch (error) {
          if (loadGeneration === generation) dependencies.onWorkletError?.(error);
          return null;
        } finally {
          if (loadGeneration === generation) workletLoading = null;
        }
      })();
    }
    return workletLoading;
  }

  function connectTrack(trackId: string, throughWorklet: boolean): void {
    const current = context;
    if (!current) return;
    const output = panners.get(trackId) ?? sources.get(trackId);
    if (!output) return;
    output.disconnect();
    if (throughWorklet && worklet) {
      output.connect(worklet as unknown as AudioNode);
    } else {
      output.connect(current.destination);
    }
  }

  function connectAll(throughWorklet: boolean): void {
    routedThroughWorklet = throughWorklet;
    for (const trackId of sources.keys()) connectTrack(trackId, throughWorklet);
  }

  async function applyRouting(): Promise<void> {
    if (semitones === 0) {
      connectAll(false);
      return;
    }

    const node = await ensureWorklet();
    if (!node) {
      // The worklet is unavailable: keep the audio audible and untransposed.
      connectAll(false);
      return;
    }
    if (semitones === 0) {
      // The offset changed back to 0 while the worklet was loading.
      connectAll(false);
      return;
    }

    node.pitchSemitones.value = semitones;
    connectAll(true);
  }

  /**
   * Binds a track's audio element to the shared graph. Passing null releases the
   * track. The MediaElementAudioSourceNode is cached per element because a media
   * element can only ever have one source node.
   */
  function attach(trackId: string, element: HTMLAudioElement | null): void {
    if (!element) {
      panners.get(trackId)?.disconnect();
      panners.delete(trackId);
      sources.get(trackId)?.disconnect();
      sources.delete(trackId);
      panValues.delete(trackId);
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
    if (previous && previous !== source) {
      previous.disconnect();
      panners.get(trackId)?.disconnect();
      panners.delete(trackId);
    }
    sources.set(trackId, source);

    const pan = panValues.get(trackId) ?? 0;
    if (pan !== 0 && current.createStereoPanner) {
      let panner = panners.get(trackId);
      if (!panner) {
        panner = current.createStereoPanner();
        panners.set(trackId, panner);
        source.disconnect();
        source.connect(panner as unknown as AudioNode);
      }
      panner.pan.value = pan;
    }
    connectTrack(trackId, routedThroughWorklet);
  }

  /** Applies a pitch offset in semitones (clamped to -12..12, 0 = bypass). */
  async function setSemitones(value: number): Promise<void> {
    const next = clampSemitones(value);
    const routingIsConsistent =
      next === 0 ? !routedThroughWorklet : worklet !== null && routedThroughWorklet;
    if (next === semitones && routingIsConsistent) {
      if (worklet) worklet.pitchSemitones.value = next;
      return;
    }
    semitones = next;
    if (worklet) worklet.pitchSemitones.value = next;
    await applyRouting();
  }

  /**
   * Applies a stereo pan (-1 left, 0 center, 1 right) to one track. Center
   * removes the panner so the default graph stays unchanged.
   */
  function setPan(trackId: string, value: number): void {
    if (!Number.isFinite(value)) return;
    const pan = Math.max(-1, Math.min(1, value));
    panValues.set(trackId, pan);

    const current = context;
    const source = sources.get(trackId);
    if (!current || !source) return;

    const existing = panners.get(trackId);
    if (pan === 0) {
      if (!existing) return;
      existing.disconnect();
      panners.delete(trackId);
      connectTrack(trackId, routedThroughWorklet);
      return;
    }

    if (!current.createStereoPanner) return;
    if (existing) {
      existing.pan.value = pan;
      return;
    }
    const panner = current.createStereoPanner();
    panner.pan.value = pan;
    panners.set(trackId, panner);
    source.disconnect();
    source.connect(panner as unknown as AudioNode);
    connectTrack(trackId, routedThroughWorklet);
  }

  /** Resumes the shared context; call from a user gesture to satisfy autoplay policies. */
  async function resume(): Promise<void> {
    const current = ensureContext();
    if (!current) return;
    if (suspendPending) await suspendPending;
    if (current.state === "running") return;
    if (!resumePending) {
      resumePending = current
        .resume()
        .catch(() => undefined)
        .finally(() => {
          resumePending = null;
        });
    }
    await resumePending;
  }

  /** Suspends the shared context once; concurrent calls share the same operation. */
  async function suspend(): Promise<void> {
    const current = context;
    if (!current) return;
    if (resumePending) await resumePending;
    if (current.state !== "running") return;
    if (!suspendPending) {
      suspendPending = current
        .suspend()
        .catch(() => undefined)
        .finally(() => {
          suspendPending = null;
        });
    }
    await suspendPending;
  }

  /**
   * Estimated delay between the media element clock and the audible music while
   * routed through the worklet. Returns 0 when bypassing or before the worklet
   * has reported its first metrics snapshot.
   */
  function latencySeconds(): number {
    if (!routedThroughWorklet || !worklet) return 0;
    const metrics = worklet.metrics;
    if (!metrics) return 0;
    return framesToLatencySeconds(metrics.framesBuffered, context?.sampleRate ?? 0);
  }

  function dispose(): void {
    generation += 1;
    workletLoading = null;
    for (const panner of panners.values()) panner.disconnect();
    panners.clear();
    panValues.clear();
    for (const source of sources.values()) source.disconnect();
    sources.clear();
    worklet?.disconnect();
    worklet = null;
    routedThroughWorklet = false;
    void context?.close?.().catch(() => undefined);
    context = null;
  }

  return { attach, setSemitones, setPan, resume, suspend, latencySeconds, dispose };
}

export type PitchShiftController = ReturnType<typeof createPitchShift>;
