import { ref } from "vue";
import type { ChordSegment } from "../services/chord-detection";

/** Detector boundary so the engine can be replaced without touching the UI. */
export type ChordDetector = (
  audioData: ArrayBuffer,
  signal?: AbortSignal
) => Promise<ChordSegment[]>;

export type TrackChordState = {
  status: "idle" | "busy" | "ready" | "error";
  segments: ChordSegment[];
  error: string;
  notice: string;
};

const IDLE_STATE: TrackChordState = {
  status: "idle",
  segments: [],
  error: "",
  notice: "",
};

export function useTrackChords(options: { detector: ChordDetector; maxBytes?: number }) {
  const states = ref<Record<string, TrackChordState>>({});
  const versions = new Map<string, number>();
  const controllers = new Map<string, AbortController>();
  let queue: Promise<void> = Promise.resolve();

  function stateFor(trackId: string): TrackChordState {
    return states.value[trackId] ?? IDLE_STATE;
  }

  function setState(trackId: string, state: TrackChordState): void {
    states.value = { ...states.value, [trackId]: state };
  }

  function isCurrent(trackId: string, version: number, signal: AbortSignal): boolean {
    return !signal.aborted && versions.get(trackId) === version;
  }

  function cancel(trackId: string): void {
    versions.set(trackId, (versions.get(trackId) ?? 0) + 1);
    controllers.get(trackId)?.abort();
    controllers.delete(trackId);
    const state = states.value[trackId];
    if (state?.status === "busy") {
      setState(trackId, {
        ...state,
        status: state.segments.length > 0 ? "ready" : "idle",
        notice: "",
      });
    }
  }

  function remove(trackId: string): void {
    cancel(trackId);
    const next = { ...states.value };
    delete next[trackId];
    states.value = next;
    versions.delete(trackId);
  }

  function markUnavailable(trackId: string, message: string): void {
    cancel(trackId);
    setState(trackId, {
      status: "error",
      segments: [],
      error: message,
      notice: "",
    });
  }

  function reset(): void {
    for (const trackId of controllers.keys()) cancel(trackId);
    states.value = {};
    versions.clear();
    controllers.clear();
    queue = Promise.resolve();
  }

  function enqueue(task: () => Promise<void>): Promise<void> {
    queue = queue.then(task, task);
    return queue;
  }

  function analyze(trackId: string, blob: Blob, force = false): Promise<void> {
    const current = stateFor(trackId);
    if (!force && (current.status === "ready" || current.status === "busy")) {
      return Promise.resolve();
    }

    cancel(trackId);
    const version = versions.get(trackId) ?? 0;
    const controller = new AbortController();
    controllers.set(trackId, controller);
    setState(trackId, {
      status: "busy",
      segments: current.segments,
      error: "",
      notice: "",
    });

    return enqueue(async () => {
      if (!isCurrent(trackId, version, controller.signal)) return;
      try {
        const input =
          options.maxBytes !== undefined && blob.size > options.maxBytes
            ? blob.slice(0, options.maxBytes)
            : blob;
        const audioData = await input.arrayBuffer();
        if (!isCurrent(trackId, version, controller.signal)) return;
        const segments = await options.detector(audioData, controller.signal);
        if (!isCurrent(trackId, version, controller.signal)) return;
        setState(trackId, {
          status: "ready",
          segments,
          error: "",
          notice: segments.length === 0 ? "No chords detected in this track." : "",
        });
      } catch {
        if (!isCurrent(trackId, version, controller.signal)) return;
        setState(trackId, {
          status: "error",
          segments: [],
          error: "Chords could not be analyzed for this track.",
          notice: "",
        });
      } finally {
        if (controllers.get(trackId) === controller) controllers.delete(trackId);
      }
    });
  }

  return { states, stateFor, analyze, cancel, remove, markUnavailable, reset };
}
