import { ApiError } from "./api";
import { authenticatedRequest } from "./auth";

const MAX_WAVEFORM_PEAKS = 2048;

export type WaveformPeaks = {
  version: 1;
  algorithm: "ffmpeg-mono-peak-v1";
  durationMs: number;
  normalization: "global_peak";
  peaks: number[];
};

type SignedAudioUrl = {
  fileId: string;
  url: string;
  expiresInSeconds: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseSignedAudioUrl(value: unknown, fileId: string): SignedAudioUrl {
  if (
    !isRecord(value) ||
    value.fileId !== fileId ||
    typeof value.url !== "string" ||
    typeof value.expiresInSeconds !== "number" ||
    !Number.isFinite(value.expiresInSeconds) ||
    value.expiresInSeconds <= 0
  ) {
    throw new ApiError(502, "invalid_file_url_response", "The API returned an invalid audio URL.");
  }

  let url: URL;
  try {
    url = new URL(value.url);
  } catch {
    throw new ApiError(502, "invalid_file_url_response", "The API returned an invalid audio URL.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    throw new ApiError(502, "invalid_file_url_response", "The API returned an invalid audio URL.");
  }

  return { fileId, url: url.toString(), expiresInSeconds: value.expiresInSeconds };
}

function parseWaveform(value: unknown, fileId: string): WaveformPeaks {
  if (
    !isRecord(value) ||
    value.fileId !== fileId ||
    !isRecord(value.waveform) ||
    value.waveform.version !== 1 ||
    value.waveform.algorithm !== "ffmpeg-mono-peak-v1" ||
    value.waveform.normalization !== "global_peak" ||
    typeof value.waveform.durationMs !== "number" ||
    !Number.isSafeInteger(value.waveform.durationMs) ||
    value.waveform.durationMs <= 0 ||
    !Array.isArray(value.waveform.peaks) ||
    value.waveform.peaks.length < 1 ||
    value.waveform.peaks.length > MAX_WAVEFORM_PEAKS ||
    !value.waveform.peaks.every(
      (peak) => typeof peak === "number" && Number.isFinite(peak) && peak >= 0 && peak <= 1
    )
  ) {
    throw new ApiError(502, "invalid_waveform_response", "The API returned invalid waveform data.");
  }

  return {
    version: 1,
    algorithm: "ffmpeg-mono-peak-v1",
    durationMs: value.waveform.durationMs,
    normalization: "global_peak",
    peaks: value.waveform.peaks,
  };
}

export async function getFileMediaUrl(
  fileId: string,
  signal?: AbortSignal
): Promise<SignedAudioUrl> {
  const response = await authenticatedRequest<unknown>(
    `/api/files/${encodeURIComponent(fileId)}/url`,
    { signal }
  );
  return parseSignedAudioUrl(response, fileId);
}

export async function getFileWaveform(
  fileId: string,
  signal?: AbortSignal
): Promise<WaveformPeaks> {
  const response = await authenticatedRequest<unknown>(
    `/api/files/${encodeURIComponent(fileId)}/waveform`,
    { signal }
  );
  return parseWaveform(response, fileId);
}

export async function downloadAudioFile(
  fileId: string,
  fileName: string,
  signal?: AbortSignal
): Promise<void> {
  const { url } = await getFileMediaUrl(fileId, signal);
  let response: Response;
  try {
    response = await fetch(url, { credentials: "omit", signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      0,
      "audio_download_failed",
      "The audio download was interrupted. Try again."
    );
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      "audio_download_failed",
      `Storage could not download this audio file (HTTP ${response.status}).`
    );
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[.-]+/, "");
  link.href = objectUrl;
  link.download = safeName || "stem.wav";
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
