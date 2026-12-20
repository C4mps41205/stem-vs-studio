import { describe, expect, it, vi } from "vitest";
import {
  createRecordingSession,
  type RecordingSessionDeps,
  type RecordingState,
} from "./recording-session";

function createDeps(overrides: Partial<RecordingSessionDeps> = {}) {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const recorder = {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue({
      blob: new Blob(["take"]),
      durationMs: 1000,
      sampleRate: 48000,
      startContextTimeSeconds: 0,
    }),
    cancel: vi.fn(),
    isRecording: vi.fn(() => true),
  };
  const states: RecordingState[] = [];
  const deps: RecordingSessionDeps = {
    requestMicrophone: vi.fn().mockResolvedValue(stream),
    countIn: vi.fn().mockResolvedValue(undefined),
    createRecorder: vi.fn(() => recorder),
    saveTake: vi.fn().mockResolvedValue({ id: "track-1" }),
    playStems: vi.fn().mockResolvedValue(undefined),
    pauseStems: vi.fn(),
    currentPlayheadMs: vi.fn(() => 4200),
    getBpm: vi.fn(() => 120),
    beatsPerBar: vi.fn(() => 4),
    onStateChange: (state) => states.push(state),
    ...overrides,
  };
  return { deps, recorder, states, track, stream };
}

describe("recording session", () => {
  it("counts in, starts the stems and records at the playhead", async () => {
    const { deps, recorder, states, stream } = createDeps();
    const session = createRecordingSession(deps);

    await session.start("mic-1");

    expect(deps.requestMicrophone).toHaveBeenCalledWith("mic-1");
    expect(deps.countIn).toHaveBeenCalledWith(4, 120, expect.any(Function));
    expect(deps.playStems).toHaveBeenCalledTimes(1);
    expect(recorder.start).toHaveBeenCalledWith(stream, expect.any(Function));
    expect(session.getState()).toEqual({ phase: "recording", level: null, startOffsetMs: 4200 });
    expect(states.map((state) => state.phase)).toEqual(["requesting", "countin", "recording"]);
  });

  it("reports input levels while recording", async () => {
    const { deps, recorder } = createDeps();
    const session = createRecordingSession(deps);

    await session.start();
    const onLevel = recorder.start.mock.calls[0][1] as (level: {
      rms: number;
      peak: number;
      clipping: boolean;
    }) => void;
    onLevel({ rms: 0.2, peak: 0.4, clipping: false });

    expect(session.getState()).toEqual({
      phase: "recording",
      level: { rms: 0.2, peak: 0.4, clipping: false },
      startOffsetMs: 4200,
    });
  });

  it("saves the take on stop and pauses the stems", async () => {
    const { deps, recorder } = createDeps();
    const session = createRecordingSession(deps);

    await session.start();
    await expect(session.stop()).resolves.toEqual({ id: "track-1" });

    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(deps.pauseStems).toHaveBeenCalledTimes(1);
    expect(deps.saveTake).toHaveBeenCalledWith(
      expect.objectContaining({ startOffsetMs: 4200, durationMs: 1000, sampleRate: 48000 })
    );
    expect(session.getState()).toEqual({ phase: "idle" });
  });

  it("saves automatically when the recorder auto-stops", async () => {
    const { deps, recorder } = createDeps();
    const session = createRecordingSession(deps);

    await session.start();
    const options = (deps.createRecorder as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      onAutoStop: () => void;
    };
    options.onAutoStop();

    await vi.waitFor(() => expect(deps.saveTake).toHaveBeenCalledTimes(1));
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(session.getState()).toEqual({ phase: "idle" });
  });

  it("reports permission failures without starting playback", async () => {
    const { deps } = createDeps({
      requestMicrophone: vi.fn().mockRejectedValue(new Error("Microphone permission was denied.")),
    });
    const session = createRecordingSession(deps);

    await session.start();

    expect(deps.playStems).not.toHaveBeenCalled();
    expect(session.getState()).toEqual({
      phase: "error",
      message: "Microphone permission was denied.",
    });
  });

  it("cancel during the count-in releases the mic and never records", async () => {
    let resolveCount!: () => void;
    const { deps, track } = createDeps({
      countIn: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveCount = resolve;
          })
      ),
    });
    const session = createRecordingSession(deps);

    const started = session.start();
    await vi.waitFor(() => expect(deps.countIn).toHaveBeenCalled());
    session.cancel();
    resolveCount();
    await started;

    expect(track.stop).toHaveBeenCalled();
    expect(deps.playStems).not.toHaveBeenCalled();
    expect(session.getState()).toEqual({ phase: "idle" });
  });

  it("cancel during stem playback never starts a recorder", async () => {
    let resolvePlay!: () => void;
    const { deps } = createDeps({
      playStems: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolvePlay = resolve;
          })
      ),
    });
    const session = createRecordingSession(deps);

    const started = session.start();
    await vi.waitFor(() => expect(deps.playStems).toHaveBeenCalled());
    session.cancel();
    resolvePlay();
    await started;

    expect(deps.createRecorder).not.toHaveBeenCalled();
    expect(deps.pauseStems).toHaveBeenCalled();
    expect(session.getState()).toEqual({ phase: "idle" });
  });

  it("cancel while recording discards the take and pauses the stems", async () => {
    const { deps, recorder } = createDeps();
    const session = createRecordingSession(deps);

    await session.start();
    session.cancel();

    expect(recorder.cancel).toHaveBeenCalledTimes(1);
    expect(deps.pauseStems).toHaveBeenCalledTimes(1);
    expect(deps.saveTake).not.toHaveBeenCalled();
    expect(session.getState()).toEqual({ phase: "idle" });
  });

  it("reports save failures", async () => {
    const { deps } = createDeps({
      saveTake: vi.fn().mockRejectedValue(new Error("Upload failed.")),
    });
    const session = createRecordingSession(deps);

    await session.start();
    await session.stop();

    expect(session.getState()).toEqual({ phase: "error", message: "Upload failed." });
  });
});
