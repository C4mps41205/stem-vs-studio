import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedRequest } from "./auth";
import {
  getLyricsJob,
  getProjectLyrics,
  pollLyricsJob,
  saveProjectLyrics,
  transcribeProjectLyrics,
  type LyricsJob
} from "./lyrics";

vi.mock("./auth", () => ({
  authenticatedRequest: vi.fn()
}));

const request = vi.mocked(authenticatedRequest);

function lyricsResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    content: "Hello world",
    language: "en",
    source: "ai",
    segments: [{ startMs: 0, endMs: 1200, text: "Hello" }],
    ...overrides
  };
}

function jobResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "job-1",
    projectId: "project-1",
    type: "transcribe_lyrics",
    status: "queued",
    errorMessage: null,
    ...overrides
  };
}

function job(status: LyricsJob["status"], errorMessage: string | null = null): LyricsJob {
  return { id: "job-1", projectId: "project-1", type: "transcribe_lyrics", status, errorMessage };
}

describe("lyrics service", () => {
  beforeEach(() => {
    request.mockReset();
  });

  it("loads and validates a lyrics document", async () => {
    request.mockResolvedValueOnce(lyricsResponse() as never);

    await expect(getProjectLyrics("project-1")).resolves.toEqual({
      content: "Hello world",
      language: "en",
      source: "ai",
      segments: [{ startMs: 0, endMs: 1200, text: "Hello" }]
    });
    expect(request.mock.calls[0]?.[0]).toBe("/api/projects/project-1/lyrics");
  });

  it("rejects malformed lyrics documents", async () => {
    for (const response of [
      lyricsResponse({ content: 42 }),
      lyricsResponse({ source: "robot" }),
      lyricsResponse({ segments: [{ startMs: -1, text: "bad" }] }),
      lyricsResponse({ segments: [{ startMs: 10, endMs: 5, text: "bad" }] })
    ]) {
      request.mockResolvedValueOnce(response as never);
      await expect(getProjectLyrics("project-1")).rejects.toMatchObject({
        code: "invalid_lyrics_response"
      });
    }
  });

  it("saves lyrics with a PUT request", async () => {
    request.mockResolvedValueOnce(lyricsResponse({ source: "manual", language: null }) as never);

    await saveProjectLyrics("project-1", { content: "New words" });

    expect(request).toHaveBeenCalledWith(
      "/api/projects/project-1/lyrics",
      expect.objectContaining({ method: "PUT", body: { content: "New words" } })
    );
  });

  it("starts a transcription and reads its job", async () => {
    request.mockResolvedValueOnce(jobResponse() as never).mockResolvedValueOnce(jobResponse({ status: "running" }) as never);

    await expect(transcribeProjectLyrics("project-1")).resolves.toEqual(job("queued"));
    await expect(getLyricsJob("job-1")).resolves.toEqual(job("running"));

    expect(request.mock.calls[0]?.[0]).toBe("/api/projects/project-1/lyrics/transcribe");
    expect(request.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(request.mock.calls[1]?.[0]).toBe("/api/jobs/job-1");
  });

  it("rejects malformed job responses", async () => {
    request.mockResolvedValueOnce(jobResponse({ status: "paused" }) as never);
    await expect(getLyricsJob("job-1")).rejects.toMatchObject({ code: "invalid_job_response" });
  });

  it("polls until the transcription succeeds and reports every update", async () => {
    const statuses: LyricsJob["status"][] = ["queued", "running", "succeeded"];
    const readJob = vi.fn(async () => job(statuses.shift() ?? "succeeded"));
    const pause = vi.fn(async () => {});
    const updates: string[] = [];

    const result = await pollLyricsJob("job-1", {
      intervalMs: 10,
      readJob,
      pause,
      timeoutMs: 100,
      onUpdate: (update) => updates.push(update.status)
    });

    expect(result.status).toBe("succeeded");
    expect(updates).toEqual(["queued", "running", "succeeded"]);
    expect(readJob).toHaveBeenCalledTimes(3);
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it("returns a failed job with its error message", async () => {
    const readJob = vi.fn(async () => job("failed", "ASR model crashed"));

    await expect(
      pollLyricsJob("job-1", { intervalMs: 10, readJob, pause: async () => {}, timeoutMs: 100 })
    ).resolves.toEqual(job("failed", "ASR model crashed"));
  });

  it("stops polling after the bounded timeout", async () => {
    const readJob = vi.fn(async () => job("running"));
    const pause = vi.fn(async () => {});

    await expect(
      pollLyricsJob("job-1", { intervalMs: 10, readJob, pause, timeoutMs: 30 })
    ).rejects.toMatchObject({ code: "lyrics_job_timeout" });
    expect(readJob).toHaveBeenCalledTimes(3);
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it("rejects a non-positive polling interval instead of looping forever", async () => {
    const readJob = vi.fn(async () => job("queued"));

    await expect(pollLyricsJob("job-1", { intervalMs: 0, readJob })).rejects.toMatchObject({
      code: "invalid_poll_interval"
    });
    expect(readJob).not.toHaveBeenCalled();
  });

  it("stops at the wall-clock deadline even when attempts remain", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    let now = 0;
    nowSpy.mockImplementation(() => now);

    try {
      const readJob = vi.fn(async () => {
        now += 40;
        return job("running");
      });
      const pause = vi.fn(async () => {
        now += 40;
      });

      await expect(
        pollLyricsJob("job-1", { intervalMs: 10, readJob, pause, timeoutMs: 100 })
      ).rejects.toMatchObject({ code: "lyrics_job_timeout" });
      expect(readJob).toHaveBeenCalledTimes(2);
      expect(pause).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not poll an aborted request", async () => {
    const controller = new AbortController();
    controller.abort();
    const readJob = vi.fn(async () => job("queued"));

    await expect(pollLyricsJob("job-1", { readJob, signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError"
    });
    expect(readJob).not.toHaveBeenCalled();
  });
});
