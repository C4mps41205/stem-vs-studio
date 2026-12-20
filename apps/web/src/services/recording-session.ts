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

export function createRecordingSession(deps: RecordingSessionDeps): RecordingSession {
  let state: RecordingState = { phase: "idle" };
  let recorder: Recorder | null = null;
  let activeStream: MediaStream | null = null;
  let startOffsetMs = 0;
  let playingStems = false;
  let canceled = false;

  function setState(next: RecordingState) {
    state = next;
    deps.onStateChange?.(next);
  }

  function releaseStream() {
    if (!activeStream) return;
    for (const track of activeStream.getTracks()) track.stop();
    activeStream = null;
  }

  function stopStems() {
    if (!playingStems) return;
    deps.pauseStems();
    playingStems = false;
  }

  function isBusy(): boolean {
    return state.phase === "requesting" || state.phase === "countin" || state.phase === "recording" || state.phase === "uploading";
  }

  async function start(deviceId?: string): Promise<void> {
    if (isBusy()) return;
    canceled = false;
    setState({ phase: "requesting" });
    try {
      const stream = await deps.requestMicrophone(deviceId);
      activeStream = stream;
      if (canceled) {
        releaseStream();
        setState({ phase: "idle" });
        return;
      }

      setState({ phase: "countin", beat: 0 });
      await deps.countIn(deps.beatsPerBar(), deps.getBpm(), (beat) => {
        if (!canceled) setState({ phase: "countin", beat });
      });
      if (canceled) {
        releaseStream();
        setState({ phase: "idle" });
        return;
      }

      await deps.playStems();
      playingStems = true;
      const current = deps.createRecorder({
        onAutoStop: () => {
          void finishTake();
        }
      });
      recorder = current;
      await current.start(stream, (level) => {
        if (state.phase === "recording") setState({ phase: "recording", level, startOffsetMs });
      });
      // Sampled after the capture really started so the take is not placed early.
      startOffsetMs = deps.currentPlayheadMs();
      activeStream = null;
      setState({ phase: "recording", level: null, startOffsetMs });
    } catch (error) {
      releaseStream();
      stopStems();
      recorder = null;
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
    canceled = true;
    releaseStream();
    recorder?.cancel();
    recorder = null;
    stopStems();
    if (state.phase !== "idle") setState({ phase: "idle" });
  }

  return { getState: () => state, isBusy, start, stop, cancel };
}
