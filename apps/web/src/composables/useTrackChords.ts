import { ref } from "vue";
import type { ChordAnalysis, ChordAnalysisJob, ChordEvent } from "../services/chord-analysis";
import type { WorkspaceTrack } from "../services/workspace";

export type TrackChordState = {
  status: "idle" | "busy" | "ready" | "error";
  segments: ChordEvent[];
  error: string;
  notice: string;
  confidence: number;
};

export type ChordAnalysisApi = {
  list: (projectId: string, signal?: AbortSignal) => Promise<ChordAnalysis[]>;
  createJob: (
    projectId: string,
    fileObjectId: string,
    signal?: AbortSignal
  ) => Promise<ChordAnalysisJob>;
  getJob: (jobId: string, signal?: AbortSignal) => Promise<ChordAnalysisJob>;
};

const IDLE_STATE: TrackChordState = {
  status: "idle",
  segments: [],
  error: "",
  notice: "",
  confidence: 0,
};

function readyState(analysis: ChordAnalysis): TrackChordState {
  return {
    status: "ready",
    segments: analysis.chords,
    error: "",
    notice: analysis.chords.length === 0 ? "No chords detected in this track." : "",
    confidence: analysis.confidence,
  };
}

function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("The operation was aborted.", "AbortError"));
      return;
    }
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

export function useTrackChords(options: {
  projectId: () => string | null;
  api: ChordAnalysisApi;
  pollIntervalMs?: number;
}) {
  const states = ref<Record<string, TrackChordState>>({});
  const analyses = ref<Record<string, ChordAnalysis>>({});
  const controllers = new Map<string, AbortController>();
  const versions = new Map<string, number>();
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  let queue: Promise<void> = Promise.resolve();

  function enqueue(task: () => Promise<void>): Promise<void> {
    queue = queue.then(task, task);
    return queue;
  }

  function setState(trackId: string, state: TrackChordState): void {
    states.value = { ...states.value, [trackId]: state };
  }

  function stateFor(track: WorkspaceTrack): TrackChordState {
    const explicit = states.value[track.id];
    if (explicit && explicit.status !== "idle") return explicit;
    const cached = track.fileId ? analyses.value[track.fileId] : undefined;
    if (cached) return readyState(cached);
    return explicit ?? IDLE_STATE;
  }

  function isCurrent(trackId: string, version: number, signal: AbortSignal): boolean {
    return !signal.aborted && versions.get(trackId) === version;
  }

  async function hydrate(signal?: AbortSignal): Promise<void> {
    const projectId = options.projectId();
    if (!projectId) return;
    const list = await options.api.list(projectId, signal);
    analyses.value = {
      ...analyses.value,
      ...Object.fromEntries(list.map((analysis) => [analysis.fileObjectId, analysis])),
    };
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

  function markUnavailable(trackId: string, message: string): void {
    cancel(trackId);
    setState(trackId, {
      status: "error",
      segments: [],
      error: message,
      notice: "",
      confidence: 0,
    });
  }

  function remove(trackId: string): void {
    cancel(trackId);
    const next = { ...states.value };
    delete next[trackId];
    states.value = next;
    versions.delete(trackId);
  }

  function reset(): void {
    for (const trackId of controllers.keys()) cancel(trackId);
    states.value = {};
    analyses.value = {};
    versions.clear();
    controllers.clear();
  }

  async function analyze(track: WorkspaceTrack, force = false): Promise<void> {
    const projectId = options.projectId();
    const fileObjectId = track.fileId;
    if (!projectId || !fileObjectId) {
      markUnavailable(track.id, "Audio data is not available for chord analysis.");
      return;
    }
    if (!force) {
      const cached = analyses.value[fileObjectId];
      if (cached) {
        setState(track.id, readyState(cached));
        return;
      }
    }
    if (controllers.has(track.id)) {
      if (!force) return;
      cancel(track.id);
    }

    const version = (versions.get(track.id) ?? 0) + 1;
    versions.set(track.id, version);
    const controller = new AbortController();
    controllers.set(track.id, controller);
    const previous = stateFor(track);
    setState(track.id, {
      status: "busy",
      segments: previous.segments,
      error: "",
      notice: "",
      confidence: previous.confidence,
    });

    return enqueue(async () => {
      if (!isCurrent(track.id, version, controller.signal)) return;
      try {
        let job = await options.api.createJob(projectId, fileObjectId, controller.signal);
        while (job.status === "queued" || job.status === "running") {
          await wait(pollIntervalMs, controller.signal);
          job = await options.api.getJob(job.id, controller.signal);
        }
        if (job.status === "failed" || job.status === "canceled") {
          throw new Error(job.errorMessage || "Chord analysis failed.");
        }
        const list = await options.api.list(projectId, controller.signal);
        if (!isCurrent(track.id, version, controller.signal)) return;
        analyses.value = {
          ...analyses.value,
          ...Object.fromEntries(list.map((analysis) => [analysis.fileObjectId, analysis])),
        };
        const analysis = analyses.value[fileObjectId];
        if (analysis) {
          setState(track.id, readyState(analysis));
        } else {
          setState(track.id, {
            status: "error",
            segments: [],
            error: "Chord analysis finished but no result was found. Try again.",
            notice: "",
            confidence: 0,
          });
        }
      } catch {
        if (!isCurrent(track.id, version, controller.signal)) return;
        setState(track.id, {
          status: "error",
          segments: [],
          error: "Chords could not be analyzed for this track.",
          notice: "",
          confidence: 0,
        });
      } finally {
        if (controllers.get(track.id) === controller) controllers.delete(track.id);
      }
    });
  }

  return { states, analyses, stateFor, hydrate, analyze, cancel, remove, markUnavailable, reset };
}
