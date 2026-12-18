// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProjectWorkspaceView from "./ProjectWorkspaceView.vue";

const mocks = vi.hoisted(() => ({
  route: { params: { projectId: "project-1" }, query: { jobId: "job-1" } },
  getProjectDetails: vi.fn(),
  getSeparationJob: vi.fn(),
  getFileMediaUrl: vi.fn(),
  getFileWaveform: vi.fn(),
  getProjectLyrics: vi.fn(),
  saveProjectLyrics: vi.fn(),
  transcribeProjectLyrics: vi.fn(),
  pollLyricsJob: vi.fn()
}));

vi.mock("vue-router", () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ replace: vi.fn() }),
  RouterLink: {
    props: ["to"],
    template: "<a><slot /></a>"
  }
}));

vi.mock("../services/projects", () => ({
  getProjectDetails: mocks.getProjectDetails
}));

vi.mock("../services/separation", () => ({
  getSeparationJob: mocks.getSeparationJob,
  listProjectSeparationJobs: vi.fn(),
  SEPARATION_MODELS: [{ value: "2stems", label: "2 stems" }]
}));

vi.mock("../services/audio-media", () => ({
  downloadAudioFile: vi.fn(),
  getFileMediaUrl: mocks.getFileMediaUrl,
  getFileWaveform: mocks.getFileWaveform
}));

vi.mock("../services/lyrics", () => ({
  getProjectLyrics: mocks.getProjectLyrics,
  saveProjectLyrics: mocks.saveProjectLyrics,
  transcribeProjectLyrics: mocks.transcribeProjectLyrics,
  pollLyricsJob: mocks.pollLyricsJob
}));

describe("project workspace timeline navigation", () => {
  beforeEach(() => {
    mocks.getProjectDetails.mockResolvedValue({
      id: "project-1",
      name: "Test project",
      status: "ready",
      durationMs: 6000,
      sourceFileId: "source-file",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      tracks: []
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
        { fileObjectId: "other-file", stemKind: "other", name: "other.wav", sizeBytes: 100 }
      ]
    });
    mocks.getFileMediaUrl.mockImplementation(async (fileId: string) => ({
      fileId,
      url: `https://storage.example/${fileId}`,
      expiresInSeconds: 3600
    }));
    mocks.getFileWaveform.mockImplementation(async (fileId: string) => ({
      fileId,
      waveform: {
        version: 1,
        algorithm: "ffmpeg-mono-peak-v1",
        durationMs: 6000,
        normalization: "global_peak",
        peaks: [0.5]
      }
    }));
    mocks.getProjectLyrics.mockResolvedValue({
      content: "Hello lyrics",
      language: "en",
      source: "manual",
      segments: []
    });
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
      scrollBy: { configurable: true, value: scrollBy }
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
    expect((wrapper.get('button[aria-label="Scroll timeline left"]').element as HTMLButtonElement).disabled).toBe(false);
  });

  it("mutes the original mix by default when separated stems are available", async () => {
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();

    expect(wrapper.get('button[aria-label="Unmute Original mix"]').attributes("aria-pressed")).toBe("true");
  });

  it("opens the lyrics panel for the focused track and closes it with Escape", async () => {
    const wrapper = mount(ProjectWorkspaceView);
    await flushPromises();
    expect(wrapper.find("#project-lyrics-content").exists()).toBe(false);

    const trackButton = wrapper.findAll("button").find((button) => button.text() === "Original mix");
    expect(trackButton).toBeDefined();
    await trackButton!.trigger("click");
    await flushPromises();

    expect((wrapper.get("#project-lyrics-content").element as HTMLTextAreaElement).value).toBe("Hello lyrics");
    expect(wrapper.text()).toContain("Language: en");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(wrapper.find("#project-lyrics-content").exists()).toBe(false);
  });
});
