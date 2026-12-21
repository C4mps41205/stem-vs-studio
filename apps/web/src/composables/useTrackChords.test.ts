import { describe, expect, it, vi } from "vitest";
import { useTrackChords, type ChordAnalysisApi } from "./useTrackChords";
import type { ChordAnalysis, ChordAnalysisJob } from "../services/chord-analysis";
import type { WorkspaceTrack } from "../services/workspace";

const track: WorkspaceTrack = {
  id: "stem-guitar",
  trackId: null,
  startOffsetMs: 0,
  fileId: "file-guitar",
  name: "Guitar",
  kind: "stem",
  stemKind: "guitar",
  mediaUrl: null,
  mediaState: "ready",
  mediaError: null,
  waveform: null,
  waveformState: "unavailable",
  waveformError: null,
  downloadError: null,
};

const analysis: ChordAnalysis = {
  fileObjectId: "file-guitar",
  stemKind: "guitar",
  trackName: "Guitar",
  model: "lv-chordia-onnx",
  chords: [{ startMs: 0, endMs: 1000, label: "C:maj", confidence: 0.8 }],
  confidence: 0.8,
  durationMs: 1000,
  analyzedAt: "2026-12-21T00:00:00.000Z",
};

function job(status: ChordAnalysisJob["status"]): ChordAnalysisJob {
  return {
    id: "job-1",
    projectId: "project-1",
    type: "analyze_chords",
    status,
    errorMessage: status === "failed" ? "model failed" : null,
  };
}

function api(overrides: Partial<ChordAnalysisApi> = {}): ChordAnalysisApi {
  return {
    list: vi.fn(async () => [analysis]),
    createJob: vi.fn(async () => job("queued")),
    getJob: vi.fn(async () => job("succeeded")),
    ...overrides,
  };
}

describe("useTrackChords", () => {
  it("hydrates cached analyses and does not create a job for a cached track", async () => {
    const fake = api();
    const chords = useTrackChords({ projectId: () => "project-1", api: fake });

    await chords.hydrate();
    await chords.analyze(track);

    expect(fake.createJob).not.toHaveBeenCalled();
    expect(chords.stateFor(track)).toMatchObject({ status: "ready", segments: analysis.chords });
  });

  it("creates and polls a chord job, then stores the persisted analysis", async () => {
    const fake = api();
    const chords = useTrackChords({
      projectId: () => "project-1",
      api: fake,
      pollIntervalMs: 1,
    });

    await chords.analyze(track);

    expect(fake.createJob).toHaveBeenCalledWith(
      "project-1",
      "file-guitar",
      expect.any(AbortSignal)
    );
    expect(fake.getJob).toHaveBeenCalledWith("job-1", expect.any(AbortSignal));
    expect(chords.stateFor(track)).toMatchObject({ status: "ready", segments: analysis.chords });
  });

  it("serializes analyses so only one job is created at a time", async () => {
    let active = 0;
    let maxActive = 0;
    const fake = api({
      createJob: vi.fn(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return job("succeeded");
      }),
      list: vi.fn(async () => [analysis]),
    });
    const chords = useTrackChords({
      projectId: () => "project-1",
      api: fake,
      pollIntervalMs: 1,
    });
    const secondTrack = { ...track, id: "stem-piano", fileId: "file-piano", name: "Piano" };

    await Promise.all([chords.analyze(track), chords.analyze(secondTrack)]);

    expect(maxActive).toBe(1);
    expect(fake.createJob).toHaveBeenCalledTimes(2);
  });

  it("cancels a running analysis without turning it into an error", async () => {
    const fake = api({
      getJob: vi.fn(async () => job("running")),
    });
    const chords = useTrackChords({
      projectId: () => "project-1",
      api: fake,
      pollIntervalMs: 5,
    });

    const pending = chords.analyze(track);
    await vi.waitFor(() => expect(fake.createJob).toHaveBeenCalled());
    chords.cancel(track.id);
    await pending;

    expect(chords.stateFor(track).status).toBe("idle");
  });

  it("surfaces a failed job as an error state", async () => {
    const fake = api({
      getJob: vi.fn(async () => job("failed")),
    });
    const chords = useTrackChords({
      projectId: () => "project-1",
      api: fake,
      pollIntervalMs: 1,
    });

    await chords.analyze(track);

    expect(chords.stateFor(track)).toMatchObject({
      status: "error",
      error: "Chords could not be analyzed for this track.",
    });
  });

  it("surfaces a missing persisted result as an error", async () => {
    const fake = api({ list: vi.fn(async () => []) });
    const chords = useTrackChords({
      projectId: () => "project-1",
      api: fake,
      pollIntervalMs: 1,
    });

    await chords.analyze(track);

    expect(chords.stateFor(track).status).toBe("error");
  });

  it("resets cached analyses on project change", async () => {
    const chords = useTrackChords({ projectId: () => "project-1", api: api() });
    await chords.hydrate();
    expect(chords.stateFor(track).status).toBe("ready");

    chords.reset();
    expect(chords.stateFor(track).status).toBe("idle");
  });
});
