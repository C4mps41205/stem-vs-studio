// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LyricsPanel from "./LyricsPanel.vue";
import type { LyricsDocument } from "../../services/lyrics";

const mocks = vi.hoisted(() => ({
  getLyrics: vi.fn(),
  transcribe: vi.fn(),
  poll: vi.fn(),
  getJob: vi.fn(),
}));

vi.mock("../../services/lyrics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/lyrics")>();
  return {
    ...actual,
    getProjectLyrics: mocks.getLyrics,
    transcribeProjectLyrics: mocks.transcribe,
    pollLyricsJob: mocks.poll,
    getLyricsJob: mocks.getJob,
  };
});

const fullLyrics: LyricsDocument = {
  content: "Hello world\nSecond line",
  language: "en",
  source: "ai",
  sourceFileId: "source-file",
  vocalsFileId: "vocals-file",
  separationModel: "htdemucs_6s",
  analysisModel: "faster-whisper-small",
  segments: [
    {
      startMs: 0,
      endMs: 1000,
      text: "Hello world",
      confidence: 0.9,
      words: [
        { startMs: 0, endMs: 500, text: "Hello", probability: 0.9 },
        { startMs: 500, endMs: 1000, text: "world", probability: 0.8 },
      ],
    },
    {
      startMs: 1000,
      endMs: 2000,
      text: "Second line",
      confidence: 0.8,
      words: [
        { startMs: 1000, endMs: 1500, text: "Second", probability: 0.8 },
        { startMs: 1500, endMs: 2000, text: "line", probability: 0.7 },
      ],
    },
  ],
};

const emptyLyrics: LyricsDocument = {
  content: "",
  language: null,
  source: "manual",
  sourceFileId: null,
  vocalsFileId: null,
  separationModel: null,
  analysisModel: null,
  segments: [],
};

function mountPanel(overrides: Record<string, unknown> = {}) {
  return mount(LyricsPanel, {
    props: {
      projectId: "project-1",
      sourceFileId: "source-file",
      chordSegments: [
        { startMs: 0, endMs: 800, label: "C:maj", confidence: 0.9 },
        { startMs: 800, endMs: 1600, label: "G:maj", confidence: 0.8 },
      ],
      currentTime: 0.2,
      open: true,
      ...overrides,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLyrics.mockResolvedValue(fullLyrics);
  mocks.transcribe.mockResolvedValue({
    id: "job-1",
    projectId: "project-1",
    type: "transcribe_lyrics",
    status: "queued",
    errorMessage: null,
  });
  mocks.poll.mockResolvedValue({
    id: "job-1",
    projectId: "project-1",
    type: "transcribe_lyrics",
    status: "succeeded",
    errorMessage: null,
  });
});

describe("lyrics panel", () => {
  it("loads stored lyrics without starting a new transcription", async () => {
    const wrapper = mountPanel();
    await flushPromises();

    expect(mocks.getLyrics).toHaveBeenCalledWith("project-1", expect.any(AbortSignal));
    expect(mocks.transcribe).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("Hello");
    expect(wrapper.text()).toContain("Second");
  });

  it("automatically transcribes when no valid lyrics are stored", async () => {
    mocks.getLyrics.mockResolvedValueOnce(emptyLyrics).mockResolvedValueOnce(fullLyrics);
    const wrapper = mountPanel();
    await flushPromises();

    expect(mocks.transcribe).toHaveBeenCalledWith("project-1", expect.any(AbortSignal));
    expect(mocks.poll).toHaveBeenCalled();
    expect(wrapper.text()).toContain("Hello");
  });

  it("places chord labels over the matching words", async () => {
    const wrapper = mountPanel();
    await flushPromises();

    const chordButtons = wrapper.findAll("button").filter((button) => /maj/.test(button.text()));
    expect(chordButtons.map((button) => button.text())).toEqual(["C:maj", "G:maj"]);
  });

  it("highlights the active lyric line", async () => {
    const wrapper = mountPanel({ currentTime: 1.2 });
    await flushPromises();

    const lines = wrapper.findAll("ol > li");
    expect(lines[1].classes()).toContain("border-accent");
    expect(lines[0].classes()).not.toContain("border-accent");
  });
});
