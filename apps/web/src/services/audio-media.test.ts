// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedRequest } from "./auth";
import { downloadAudioFile, getFileMediaUrl, getFileWaveform } from "./audio-media";

vi.mock("./auth", () => ({
  authenticatedRequest: vi.fn(),
}));

const request = vi.mocked(authenticatedRequest);

describe("secure audio media API", () => {
  beforeEach(() => {
    request.mockReset();
    vi.unstubAllGlobals();
  });

  it("validates the signed media URL and requests the owner-checked endpoint", async () => {
    request.mockResolvedValueOnce({
      fileId: "file-1",
      url: "https://storage.example/audio.wav?signature=temporary",
      expiresInSeconds: 3600,
    } as never);

    await expect(getFileMediaUrl("file-1")).resolves.toMatchObject({
      fileId: "file-1",
      url: expect.stringContaining("storage.example/audio.wav"),
    });
    expect(request).toHaveBeenCalledWith("/api/files/file-1/url", { signal: undefined });
  });

  it("rejects insecure or incomplete signed URL responses", async () => {
    request.mockResolvedValueOnce({
      fileId: "file-1",
      url: "javascript:alert(1)",
      expiresInSeconds: 3600,
    } as never);

    await expect(getFileMediaUrl("file-1")).rejects.toMatchObject({
      code: "invalid_file_url_response",
    });
  });

  it("validates normalized waveform data from the authenticated waveform API", async () => {
    request.mockResolvedValueOnce({
      fileId: "file-1",
      waveform: {
        version: 1,
        algorithm: "ffmpeg-mono-peak-v1",
        durationMs: 2000,
        normalization: "global_peak",
        peaks: [0, 0.5, 1],
      },
    } as never);

    await expect(getFileWaveform("file-1")).resolves.toMatchObject({
      durationMs: 2000,
      peaks: [0, 0.5, 1],
    });
    expect(request).toHaveBeenCalledWith("/api/files/file-1/waveform", { signal: undefined });
  });

  it("downloads a stem from a fresh signed URL without sending API credentials to storage", async () => {
    request.mockResolvedValueOnce({
      fileId: "file-1",
      url: "https://storage.example/audio.wav?signature=temporary",
      expiresInSeconds: 3600,
    } as never);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => new Blob(["audio"]),
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:stem-download");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    vi.useFakeTimers();

    await downloadAudioFile("file-1", "Vocals stem.wav");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://storage.example/audio.wav?signature=temporary",
      expect.objectContaining({ credentials: "omit" })
    );
    expect(click).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith("/api/files/file-1/url", { signal: undefined });
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:stem-download");
    vi.useRealTimers();
  });

  it("surfaces storage download failures instead of reporting a successful download", async () => {
    request.mockResolvedValueOnce({
      fileId: "file-1",
      url: "https://storage.example/audio.wav?signature=temporary",
      expiresInSeconds: 3600,
    } as never);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403 }));

    await expect(downloadAudioFile("file-1", "vocals.wav")).rejects.toMatchObject({
      status: 403,
      code: "audio_download_failed",
    });
  });
});
