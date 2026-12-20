import { errorMessage } from "./api";
import type { CaptureResult, InputLevel, Recorder, RecorderOptions } from "./recording";

export type RecordingState =
  | { phase: "idle" }
  | { phase: "requesting" }
  | { phase: "countin"; beat: number }
  | { phase: "recording"; level: InputLevel | null; startOffsetMs: number }
  | { phase: "uploading" }
  | { phase: "error"; message: string };

export type RecordingSessionDeps = {
  requestMicrophone(deviceId?: string): Promise<MediaStream>;
  countIn(beats: number, bpm: number, onBeat?: (beat: number) => void): Promise<void>;
  createRecorder(options?: RecorderOptions): Recorder;
  saveTake(take: CaptureResult & { startOffsetMs: number }): Promise<{ id: string }>;
  playStems(): Promise<void>;
  pauseStems(): void;
  currentPlayheadMs(): number;
  getBpm(): number;
  beatsPerBar(): number;
  onStateChange?(state: RecordingState): void;
};

export type RecordingSession = {
  getState(): RecordingState;
  isBusy(): boolean;
  start(deviceId?: string): Promise<void>;
  stop(): Promise<{ id: string } | null>;
  cancel(): void;
};

function stopTracks(stream: MediaStream | null) {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}

export function createRecordingSession(deps: RecordingSessionDeps): RecordingSession {
  let state: RecordingState = { phase: "idle" };
  let recorder: Recorder | null = null;
  let activeStream: MediaStream | null = null;
  let startOffsetMs = 0;
  let playingStems = false;
  // Every start (and every cancel) bumps the generation; a stale start never
  // mutates state or keeps resources after its awaits settle.
  let startGeneration = 0;

  function setState(next: RecordingState) {
    state = next;
    deps.onStateChange?.(next);
  }

  function stopStems() {
    if (!playingStems) return;
    deps.pauseStems();
    playingStems = false;
  }

  function isBusy(): boolean {
    return (
      state.phase === "requesting" ||
      state.phase === "countin" ||
      state.phase === "recording" ||
      state.phase === "uploading"
    );
  }

  async function start(deviceId?: string): Promise<void> {
    if (isBusy()) return;
    const generation = ++startGeneration;
    const isCurrent = () => generation === startGeneration;
    let stream: MediaStream | null = null;

    setState({ phase: "requesting" });
    try {
      stream = await deps.requestMicrophone(deviceId);
      if (!isCurrent()) {
        stopTracks(stream);
        return;
      }
      activeStream = stream;

      setState({ phase: "countin", beat: 0 });
      await deps.countIn(deps.beatsPerBar(), deps.getBpm(), (beat) => {
        if (isCurrent()) setState({ phase: "countin", beat });
      });
      if (!isCurrent()) {
        if (activeStream === stream) {
          stopTracks(stream);
          activeStream = null;
        }
        return;
      }

      playingStems = true;
      await deps.playStems();
      if (!isCurrent()) {
        stopStems();
        if (activeStream === stream) {
          stopTracks(stream);
          activeStream = null;
        }
        return;
      }

      const current = deps.createRecorder({
        onAutoStop: () => {
          void finishTake();
        },
      });
      recorder = current;
      await current.start(stream, (level) => {
        if (isCurrent() && state.phase === "recording") {
          setState({ phase: "recording", level, startOffsetMs });
        }
      });
      if (!isCurrent()) {
        current.cancel();
        recorder = null;
        stopStems();
        if (activeStream === stream) {
          stopTracks(stream);
          activeStream = null;
        }
        return;
      }

      // Sampled after the capture really started so the take is not placed early.
      startOffsetMs = deps.currentPlayheadMs();
      activeStream = null;
      setState({ phase: "recording", level: null, startOffsetMs });
    } catch (error) {
      if (stream) stopTracks(stream);
      if (activeStream === stream) activeStream = null;
      if (recorder) {
        recorder.cancel();
        recorder = null;
      }
      stopStems();
      if (!isCurrent()) return;
      setState({ phase: "error", message: errorMessage(error, "Recording could not start.") });
    }
  }

  async function finishTake(): Promise<{ id: string } | null> {
    if (!recorder || state.phase !== "recording") return null;
    const current = recorder;
    recorder = null;
    setState({ phase: "uploading" });
    try {
      const capture = await current.stop();
      stopStems();
      const track = await deps.saveTake({ ...capture, startOffsetMs });
      setState({ phase: "idle" });
      return track;
    } catch (error) {
      stopStems();
      setState({ phase: "error", message: errorMessage(error, "The take could not be saved.") });
      return null;
    }
  }

  function stop(): Promise<{ id: string } | null> {
    return finishTake();
  }

  function cancel(): void {
    startGeneration += 1;
    stopTracks(activeStream);
    activeStream = null;
    recorder?.cancel();
    recorder = null;
    stopStems();
    if (state.phase !== "idle") setState({ phase: "idle" });
  }

  return { getState: () => state, isBusy, start, stop, cancel };
}
