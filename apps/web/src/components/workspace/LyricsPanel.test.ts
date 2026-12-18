// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import LyricsPanel from "./LyricsPanel.vue";
import { ApiError } from "../../services/api";
import type { LyricsDocument, LyricsJob } from "../../services/lyrics";

const mocks = vi.hoisted(() => ({
  getProjectLyrics: vi.fn(),
  saveProjectLyrics: vi.fn(),
  transcribeProjectLyrics: vi.fn(),
  pollLyricsJob: vi.fn()
}));

vi.mock("../../services/lyrics", () => mocks);

function lyricsDocument(overrides: Partial<LyricsDocument> = {}): LyricsDocument {
  return {
    content: "Hello from the panel",
    language: "en",
    source: "ai",
    segments: [{ startMs: 1000, endMs: 2000, text: "Hello" }],
    ...overrides
  };
}

function lyricsJob(status: LyricsJob["status"], errorMessage: string | null = null): LyricsJob {
  return { id: "job-1", projectId: "project-1", type: "transcribe_lyrics", status, errorMessage };
}

let wrapper: VueWrapper | null = null;

function mountPanel(props: { projectId?: string; open?: boolean } = {}) {
  wrapper = mount(LyricsPanel, {
    attachTo: document.body,
    props: { projectId: "project-1", open: true, ...props }
  });
  return wrapper;
}

function findButton(panel: VueWrapper, label: string) {
  const button = panel.findAll("button").find((candidate) => candidate.text().includes(label));
  if (!button) throw new Error(`Button "${label}" was not rendered.`);
  return button;
}

beforeEach(() => {
  mocks.getProjectLyrics.mockReset().mockResolvedValue(lyricsDocument());
  mocks.saveProjectLyrics.mockReset();
  mocks.transcribeProjectLyrics.mockReset();
  mocks.pollLyricsJob.mockReset();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  document.body.innerHTML = "";
});

describe("lyrics panel", () => {
  it("renders lyrics with the source badge, language, and timed segments", async () => {
    const panel = mountPanel();
    await flushPromises();

    expect((panel.get("#project-lyrics-content").element as HTMLTextAreaElement).value).toBe(
      "Hello from the panel"
    );
    expect(panel.text()).toContain("AI");
    expect(panel.text()).toContain("Language: en");
    expect(panel.text()).toContain("0:01");
    expect(panel.text()).toContain("Hello");
  });

  it("shows a friendly empty state", async () => {
    mocks.getProjectLyrics.mockResolvedValueOnce(
      lyricsDocument({ content: "", language: null, source: "manual", segments: [] })
    );

    const panel = mountPanel();
    await flushPromises();

    expect(panel.text()).toContain("No lyrics yet");
  });

  it("shows a loading skeleton before the lyrics arrive", async () => {
    let resolveLyrics: (value: LyricsDocument) => void = () => {};
    mocks.getProjectLyrics.mockReturnValueOnce(
      new Promise<LyricsDocument>((resolve) => {
        resolveLyrics = resolve;
      })
    );

    const panel = mountPanel();
    await nextTick();
    expect(panel.find('[data-testid="lyrics-skeleton"]').exists()).toBe(true);

    resolveLyrics(lyricsDocument());
    await flushPromises();
    expect(panel.find('[data-testid="lyrics-skeleton"]').exists()).toBe(false);
  });

  it("shows an error state and retries the request", async () => {
    mocks.getProjectLyrics.mockRejectedValueOnce(new Error("Lyrics endpoint unavailable"));

    const panel = mountPanel();
    await flushPromises();
    expect(panel.get('[role="alert"]').text()).toContain("Lyrics endpoint unavailable");

    await findButton(panel, "Retry").trigger("click");
    await flushPromises();
    expect(panel.find("#project-lyrics-content").exists()).toBe(true);
  });

  it("saves edited lyrics and keeps the language", async () => {
    mocks.saveProjectLyrics.mockResolvedValue(
      lyricsDocument({ content: "Edited words", source: "manual", segments: [] })
    );

    const panel = mountPanel();
    await flushPromises();
    await panel.get("textarea").setValue("Edited words");
    await panel.get("form").trigger("submit");
    await flushPromises();

    expect(mocks.saveProjectLyrics).toHaveBeenCalledWith("project-1", {
      content: "Edited words",
      language: "en"
    });
    expect(panel.text()).toContain("Lyrics saved.");
    expect(panel.text()).toContain("Manual");
  });

  it("transcribes with AI, reports progress, and refreshes the lyrics", async () => {
    mocks.getProjectLyrics
      .mockResolvedValueOnce(lyricsDocument({ content: "Before", source: "manual", segments: [] }))
      .mockResolvedValueOnce(lyricsDocument({ content: "After AI", source: "ai", segments: [] }));
    mocks.transcribeProjectLyrics.mockResolvedValue(lyricsJob("queued"));
    mocks.pollLyricsJob.mockImplementation(
      async (_jobId: string, options: { onUpdate?: (job: LyricsJob) => void }) => {
        options.onUpdate?.(lyricsJob("running"));
        return lyricsJob("succeeded");
      }
    );

    const panel = mountPanel();
    await flushPromises();
    await findButton(panel, "Transcribe with AI").trigger("click");
    await flushPromises();

    expect(mocks.transcribeProjectLyrics).toHaveBeenCalledWith("project-1", expect.any(AbortSignal));
    expect(mocks.pollLyricsJob).toHaveBeenCalledWith("job-1", expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect((panel.get("#project-lyrics-content").element as HTMLTextAreaElement).value).toBe("After AI");
    expect(panel.text()).toContain("Transcription complete");
  });

  it("surfaces a failed transcription job", async () => {
    mocks.transcribeProjectLyrics.mockResolvedValue(lyricsJob("queued"));
    mocks.pollLyricsJob.mockResolvedValue(lyricsJob("failed", "ASR model crashed"));

    const panel = mountPanel();
    await flushPromises();
    await findButton(panel, "Transcribe with AI").trigger("click");
    await flushPromises();

    expect(panel.text()).toContain("ASR model crashed");
  });

  it("explains an already active transcription", async () => {
    mocks.transcribeProjectLyrics.mockRejectedValue(
      new ApiError(409, "active_job_exists", "User already has a queued or running job.")
    );

    const panel = mountPanel();
    await flushPromises();
    await findButton(panel, "Transcribe with AI").trigger("click");
    await flushPromises();

    expect(panel.text()).toContain("already queued or running");
  });

  it("closes on Escape and restores focus to the trigger", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Focus track";
    document.body.appendChild(trigger);
    trigger.focus();

    const panel = mountPanel({ open: false });
    await panel.setProps({ open: true });
    await flushPromises();
    expect(document.activeElement).toBe(panel.get('aside[aria-label="Project lyrics"]').element);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(panel.emitted("close")).toHaveLength(1);

    await panel.setProps({ open: false });
    expect(document.activeElement).toBe(trigger);
  });

  it("resizes with pointer events and the keyboard within bounds", async () => {
    const panel = mountPanel();
    await flushPromises();
    const handle = panel.get('[role="separator"]');

    await handle.trigger("pointerdown", { clientX: 500, pointerId: 1 });
    await handle.trigger("pointermove", { clientX: 440, pointerId: 1 });
    expect(handle.attributes("aria-valuenow")).toBe("420");
    await handle.trigger("pointerup", { clientX: 440, pointerId: 1 });
    expect(document.body.style.userSelect).toBe("");

    await handle.trigger("keydown", { key: "ArrowLeft" });
    expect(handle.attributes("aria-valuenow")).toBe("444");
    await handle.trigger("keydown", { key: "ArrowRight" });
    expect(handle.attributes("aria-valuenow")).toBe("420");

    await handle.trigger("pointerdown", { clientX: 500, pointerId: 2 });
    await handle.trigger("pointermove", { clientX: 900, pointerId: 2 });
    expect(handle.attributes("aria-valuenow")).toBe("280");
    await handle.trigger("pointerup", { clientX: 900, pointerId: 2 });
  });

  it("offers a reopen control without fetching while closed", async () => {
    const panel = mountPanel({ open: false });

    await panel.get('button[aria-label="Open lyrics panel"]').trigger("click");

    expect(panel.emitted("open")).toHaveLength(1);
    expect(mocks.getProjectLyrics).not.toHaveBeenCalled();
  });
});
