// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import ProjectWorkspaceView from "./ProjectWorkspaceView.vue";

const mocks = vi.hoisted(() => ({
  route: { params: { projectId: "project-1" }, query: { jobId: "job-1" } },
  getProjectDetails: vi.fn(),
  createTempoAnalysisJob: vi.fn(),
  getTempoAnalysisJob: vi.fn(),
  getTimeline: vi.fn(),
  updatePlaybackPreferences: vi.fn(),
  getSeparationJob: vi.fn(),
  getFileMediaUrl: vi.fn(),
  getFileWaveform: vi.fn(),
  detectKey: vi.fn(),
  pitchShift: {
    attach: vi.fn(),
    setSemitones: vi.fn(() => Promise.resolve()),
    setPan: vi.fn(),
    resume: vi.fn(() => Promise.resolve()),
    suspend: vi.fn(() => Promise.resolve()),
    dispose: vi.fn(),
    latencySeconds: vi.fn(() => 0),
  },
}));

vi.mock("vue-router", () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ replace: vi.fn() }),
  RouterLink: {
    props: ["to"],
    template: "<a><slot /></a>",
  },
}));

vi.mock("../services/projects", () => ({
  createTempoAnalysisJob: mocks.createTempoAnalysisJob,
  getTempoAnalysisJob: mocks.getTempoAnalysisJob,
  getProjectDetails: mocks.getProjectDetails,
  updatePlaybackPreferences: mocks.updatePlaybackPreferences,
}));

vi.mock("../services/timeline", () => ({
  getTimeline: mocks.getTimeline,
  createTimelineVersion: vi.fn(),
  listTimelineVersions: vi.fn(),
  setCurrentTimelineVersion: vi.fn(),
  defaultClickSettings: { timbre: "click", subdivision: "1", accent: true, countInBars: 1 },
}));

vi.mock("../services/separation", () => ({
  getSeparationJob: mocks.getSeparationJob,
  listProjectSeparationJobs: vi.fn(),
  SEPARATION_MODELS: [{ value: "2stems", label: "2 stems" }],
}));

vi.mock("../services/audio-media", () => ({
  downloadAudioFile: vi.fn(),
  getFileMediaUrl: mocks.getFileMediaUrl,
  getFileWaveform: mocks.getFileWaveform,
}));

vi.mock("../services/pitch-shift", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/pitch-shift")>();
  return { ...actual, createPitchShift: () => mocks.pitchShift };
});

vi.mock("../services/key-detection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/key-detection")>();
  return { ...actual, detectKey: mocks.detectKey };
});

/** jsdom has no object-URL support: install it for media preloading and restore it afterwards. */
function stubObjectUrls(): () => void {
  const target = URL as unknown as Record<string, unknown>;
  const originalCreate = target.createObjectURL;
  const originalRevoke = target.revokeObjectURL;
  target.createObjectURL = vi.fn(() => "blob:test");
  target.revokeObjectURL = vi.fn();
  return () => {
    if (originalCreate === undefined) Reflect.deleteProperty(URL, "createObjectURL");
    else target.createObjectURL = originalCreate;
    if (originalRevoke === undefined) Reflect.deleteProperty(URL, "revokeObjectURL");
    else target.revokeObjectURL = originalRevoke;
  };
}

describe("project workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // jsdom does not implement media playback; unmounting the view calls pause().
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    mocks.pitchShift.setSemitones.mockResolvedValue(undefined);
    mocks.pitchShift.resume.mockResolvedValue(undefined);
    mocks.pitchShift.suspend.mockResolvedValue(undefined);
    mocks.pitchShift.latencySeconds.mockReturnValue(0);
    mocks.detectKey.mockResolvedValue({ key: "C", confidence: 0 });
    mocks.updatePlaybackPreferences.mockImplementation(
      async (
        _projectId: string,
        update: { originalKey?: string | null; pitchOffset?: number }
      ) => ({
        originalKey: update.originalKey ?? null,
        pitchOffset: update.pitchOffset ?? 0,
      })
    );
    mocks.getProjectDetails.mockResolvedValue({
      id: "project-1",
      name: "Test project",
      status: "ready",
      durationMs: 6000,
      sourceFileId: "source-file",
      originalKey: null,
      pitchOffset: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      tracks: [],
    });
    mocks.getTimeline.mockResolvedValue({
      id: "tv1",
      projectId: "project-1",
      versionNumber: 1,
      source: "manual",
      bpmMode: "fixed",
      bpm: 120,
      beatOffsetMs: 0,
      timeSignatureNum: 4,
      timeSignatureDen: 4,
      tempoMap: [],
      clickSettings: { timbre: "click", subdivision: "1", accent: true, countInBars: 1 },
      createdAt: "2026-01-01T00:00:00.000Z",
      markers: [],
      guideCues: [],
    });
    mocks.createTempoAnalysisJob.mockResolvedValue({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "queued",
      errorMessage: null,
    });
    mocks.getTempoAnalysisJob.mockResolvedValue({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "succeeded",
      errorMessage: null,
    });
    mocks.getSeparationJob.mockResolvedValue({
      id: "job-1",
      projectId: "project-1",
      type: "separate",
      status: "succeeded",
      model: "2stems",
      errorMessage: null,
      stems: [
        { fileObjectId: "vocals-file", stemKind: "vocals", name: "vocals.wav", sizeBytes: 100 },
        { fileObjectId: "other-file", stemKind: "other", name: "other.wav", sizeBytes: 100 },
      ],
    });
    mocks.getFileMediaUrl.mockImplementation(async (fileId: string) => ({
      fileId,
      url: `https://storage.example/${fileId}`,
      expiresInSeconds: 3600,
    }));
    mocks.getFileWaveform.mockImplementation(async (fileId: string) => ({
      fileId,
      waveform: {
        version: 1,
        algorithm: "ffmpeg-mono-peak-v1",
        durationMs: 6000,
        normalization: "global_peak",
        peaks: [0.5],
      },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("exposes keyboard-focusable scroll controls for an overflowing timeline", async () => {
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    const viewport = wrapper.get('[aria-label="Scrollable audio timeline"]');
    expect(viewport.attributes("role")).toBe("region");
    expect(viewport.attributes("tabindex")).toBe("0");

    const element = viewport.element as HTMLElement;
    const scrollBy = vi.fn();
    Object.defineProperties(element, {
      clientWidth: { configurable: true, value: 320 },
      scrollWidth: { configurable: true, value: 864 },
      scrollLeft: { configurable: true, writable: true, value: 0 },
      scrollBy: { configurable: true, value: scrollBy },
    });
    await viewport.trigger("scroll");
    await nextTick();

    const rightButton = wrapper.get('button[aria-label="Scroll timeline right"]');
    expect((rightButton.element as HTMLButtonElement).disabled).toBe(false);
    await rightButton.trigger("click");
    expect(scrollBy).toHaveBeenCalledWith({ left: 240, behavior: "smooth" });

    element.scrollLeft = 240;
    await viewport.trigger("scroll");
    await nextTick();
    expect(
      (wrapper.get('button[aria-label="Scroll timeline left"]').element as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });

  it("mutes the original mix by default when separated stems are available", async () => {
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    expect(wrapper.get('button[aria-label="Unmute Original mix"]').attributes("aria-pressed")).toBe(
      "true"
    );
  });

  it("routes transport pitch changes to the shifter", async () => {
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    await wrapper.get('button[aria-label="Raise pitch"]').trigger("click");
    expect(mocks.pitchShift.setSemitones).toHaveBeenLastCalledWith(1);
  });

  it("resets the pitch offset from the transport", async () => {
    mocks.getProjectDetails.mockResolvedValue({
      id: "project-1",
      name: "Test project",
      status: "ready",
      durationMs: 6000,
      sourceFileId: "source-file",
      originalKey: "D",
      pitchOffset: -3,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      tracks: [],
    });

    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();
    expect(wrapper.get('button[aria-label^="Reset pitch"]').text()).toBe("B (-3)");

    await wrapper.get('button[aria-label^="Reset pitch"]').trigger("click");
    expect(mocks.pitchShift.setSemitones).toHaveBeenLastCalledWith(0);
  });

  it("polls tempo analysis and applies the detected BPM to the metronome", async () => {
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();
    vi.useFakeTimers();
    mocks.getTimeline.mockResolvedValueOnce({
      id: "tv2",
      projectId: "project-1",
      versionNumber: 2,
      source: "auto",
      bpmMode: "fixed",
      bpm: 136,
      beatOffsetMs: 0,
      timeSignatureNum: 4,
      timeSignatureDen: 4,
      tempoMap: [{ positionMs: 0, bpm: 136 }],
      clickSettings: { timbre: "click", subdivision: "1", accent: true, countInBars: 1 },
      createdAt: "2026-01-01T00:00:00.000Z",
      markers: [],
      guideCues: [],
    });

    const analyzeButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Analyze Tempo"));
    expect(analyzeButton).toBeDefined();
    await analyzeButton!.trigger("click");
    await flushPromises();

    expect(mocks.createTempoAnalysisJob).toHaveBeenCalledWith("project-1", expect.any(AbortSignal));
    expect(analyzeButton!.attributes("aria-busy")).toBe("true");
    expect(analyzeButton!.attributes("disabled")).toBeDefined();
    expect(analyzeButton!.text()).toContain("Analyzing…");
    expect(wrapper.text()).toContain("Tempo analysis job created. Detecting tempo…");

    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();

    expect(mocks.getTempoAnalysisJob).toHaveBeenCalledWith("tempo-job-1", expect.any(AbortSignal));
    expect(wrapper.text()).toContain("Tempo analysis complete. Metronome set to 136 BPM.");
    expect(wrapper.get('input[type="number"]').element).toHaveProperty("value", "136");
    expect(analyzeButton!.attributes("disabled")).toBeUndefined();
    expect(analyzeButton!.attributes("aria-busy")).toBe("false");
    expect(analyzeButton!.text()).toContain("Analyze Tempo");
    wrapper.unmount();
  });

  it("shows an error and re-enables the button when tempo analysis creation fails", async () => {
    mocks.createTempoAnalysisJob.mockRejectedValueOnce(new Error("Tempo service unavailable"));
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    const analyzeButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Analyze Tempo"));
    expect(analyzeButton).toBeDefined();
    await analyzeButton!.trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("Tempo service unavailable");
    expect(analyzeButton!.attributes("disabled")).toBeUndefined();
    expect(analyzeButton!.text()).toContain("Analyze Tempo");
    wrapper.unmount();
  });

  it("shows a job failure message and re-enables the button when polling returns failed", async () => {
    vi.useFakeTimers();
    mocks.getTempoAnalysisJob.mockResolvedValueOnce({
      id: "tempo-job-1",
      projectId: "project-1",
      type: "analyze_tempo",
      status: "failed",
      errorMessage: "No clear tempo found.",
    });
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    const analyzeButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Analyze Tempo"));
    await analyzeButton!.trigger("click");
    await flushPromises();
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();

    expect(wrapper.text()).toContain("No clear tempo found.");
    expect(analyzeButton!.attributes("disabled")).toBeUndefined();
    expect(analyzeButton!.text()).toContain("Analyze Tempo");
    wrapper.unmount();
  });

  it("surfaces timeline refresh errors after a successful tempo analysis", async () => {
    vi.useFakeTimers();
    mocks.getTimeline
      .mockResolvedValueOnce({
        id: "tv1",
        projectId: "project-1",
        versionNumber: 1,
        source: "manual",
        bpmMode: "fixed",
        bpm: 120,
        beatOffsetMs: 0,
        timeSignatureNum: 4,
        timeSignatureDen: 4,
        tempoMap: [],
        clickSettings: { timbre: "click", subdivision: "1", accent: true, countInBars: 1 },
        createdAt: "2026-01-01T00:00:00.000Z",
        markers: [],
        guideCues: [],
      })
      .mockRejectedValueOnce(new Error("Timeline unavailable"));

    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    const analyzeButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Analyze Tempo"));
    await analyzeButton!.trigger("click");
    await flushPromises();
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();

    expect(wrapper.text()).toContain("Tempo was detected, but the timeline could not be refreshed");
    expect(wrapper.text()).toContain("Timeline unavailable");
    expect(analyzeButton!.attributes("disabled")).toBeUndefined();
    expect(analyzeButton!.text()).toContain("Analyze Tempo");
    wrapper.unmount();
  });

  it("applies the detected key only when the project has no saved key", async () => {
    const blob = {
      size: 8,
      arrayBuffer: vi.fn(async () => new ArrayBuffer(8)),
      slice: vi.fn(),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => blob }))
    );
    const restoreObjectUrls = stubObjectUrls();
    mocks.detectKey.mockResolvedValue({ key: "G", confidence: 0.8 });

    try {
      const wrapper = mount(ProjectWorkspaceView);
      await flushPromises();
      await vi.waitFor(() => {
        expect(wrapper.get('button[aria-label^="Reset pitch"]').text()).toBe("G");
      });
      expect(mocks.detectKey).toHaveBeenCalled();
      wrapper.unmount();
    } finally {
      restoreObjectUrls();
    }
  });

  it("keeps a saved key when detection finds a different one", async () => {
    const blob = {
      size: 8,
      arrayBuffer: vi.fn(async () => new ArrayBuffer(8)),
      slice: vi.fn(),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => blob }))
    );
    const restoreObjectUrls = stubObjectUrls();
    mocks.getProjectDetails.mockResolvedValue({
      id: "project-1",
      name: "Test project",
      status: "ready",
      durationMs: 6000,
      sourceFileId: "source-file",
      originalKey: "Bb",
      pitchOffset: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      tracks: [],
    });
    mocks.detectKey.mockResolvedValue({ key: "G", confidence: 0.8 });

    try {
      const wrapper = mount(ProjectWorkspaceView);
      await flushPromises();
      await vi.waitFor(() => expect(mocks.detectKey).toHaveBeenCalled());
      await flushPromises();
      expect(wrapper.get('button[aria-label^="Reset pitch"]').text()).toBe("Bb");
      wrapper.unmount();
    } finally {
      restoreObjectUrls();
    }
  });

  it("lets a user re-detect and replace a previously saved key", async () => {
    const blob = {
      size: 8,
      arrayBuffer: vi.fn(async () => new ArrayBuffer(8)),
      slice: vi.fn(),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => blob }))
    );
    const restoreObjectUrls = stubObjectUrls();
    mocks.getProjectDetails.mockResolvedValue({
      id: "project-1",
      name: "Test project",
      status: "ready",
      durationMs: 6000,
      sourceFileId: "source-file",
      originalKey: "A",
      pitchOffset: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      tracks: [],
    });
    mocks.detectKey.mockResolvedValue({ key: "Am", confidence: 0.9 });

    try {
      const wrapper = mount(ProjectWorkspaceView);
      await flushPromises();
      expect(wrapper.get('button[aria-label^="Reset pitch"]').text()).toBe("A");

      await wrapper.get('button[aria-label="Detect key again"]').trigger("click");
      await vi.waitFor(() => {
        expect(wrapper.get('button[aria-label^="Reset pitch"]').text()).toBe("Am");
      });
      expect(mocks.detectKey).toHaveBeenCalledTimes(2);
      wrapper.unmount();
    } finally {
      restoreObjectUrls();
    }
  });

  it("restores the saved pitch offset and persists changes after the debounce", async () => {
    mocks.getProjectDetails.mockResolvedValue({
      id: "project-1",
      name: "Test project",
      status: "ready",
      durationMs: 6000,
      sourceFileId: "source-file",
      originalKey: "D",
      pitchOffset: 2,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      tracks: [],
    });

    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    expect(mocks.pitchShift.setSemitones).toHaveBeenCalledWith(2);
    expect(wrapper.get('button[aria-label^="Reset pitch"]').text()).toBe("E (+2)");

    vi.useFakeTimers();
    await wrapper.get('button[aria-label="Raise pitch"]').trigger("click");
    expect(mocks.pitchShift.setSemitones).toHaveBeenLastCalledWith(3);
    expect(mocks.updatePlaybackPreferences).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(700);
    expect(mocks.updatePlaybackPreferences).toHaveBeenCalledWith("project-1", {
      originalKey: "D",
      pitchOffset: 3,
    });
    wrapper.unmount();
  });
});
