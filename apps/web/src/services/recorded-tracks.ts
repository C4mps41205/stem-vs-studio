import { ApiError } from "./api";
import { authenticatedRequest } from "./auth";
import { encodeWav } from "./recording";

export type WaveformPeaksPayload = {
  version: 1;
  algorithm: "ffmpeg-mono-peak-v1";
  normalization: "global_peak";
  durationMs: number;
  peaks: number[];
};

export type RecordedUpload = {
  fileId: string;
  objectKey: string;
  uploadUrl: string;
  method: string;
  headers: Record<string, string>;
  expiresInSeconds: number;
};

export type RecordedTrack = {
  id: string;
  type: string;
  name: string;
  sourceFileId: string | null;
  startOffsetMs: number;
};

export type RecordedTrackUpdate = {
  name?: string;
  startOffsetMs?: number;
  volumeDb?: number;
  pan?: number;
  isMuted?: boolean;
  isSolo?: boolean;
};

const MAX_WAVEFORM_BUCKETS = 2048;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseUpload(value: unknown): RecordedUpload {
  if (
    !isRecord(value) ||
    typeof value.fileId !== "string" ||
    typeof value.objectKey !== "string" ||
    typeof value.uploadUrl !== "string" ||
    typeof value.method !== "string" ||
    !isRecord(value.headers) ||
    typeof value.expiresInSeconds !== "number"
  ) {
    throw new ApiError(502, "invalid_recording_response", "The API returned an invalid upload.");
  }
  const headers: Record<string, string> = {};
  for (const [key, header] of Object.entries(value.headers)) {
    if (typeof header === "string") headers[key] = header;
  }
  return {
    fileId: value.fileId,
    objectKey: value.objectKey,
    uploadUrl: value.uploadUrl,
    method: value.method,
    headers,
    expiresInSeconds: value.expiresInSeconds,
  };
}

function parseTrack(value: unknown): RecordedTrack {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.type !== "string" ||
    typeof value.name !== "string" ||
    !(value.sourceFileId === null || typeof value.sourceFileId === "string") ||
    typeof value.startOffsetMs !== "number"
  ) {
    throw new ApiError(
      502,
      "invalid_recording_response",
      "The API returned an invalid recorded track."
    );
  }
  return {
    id: value.id,
    type: value.type,
    name: value.name,
    sourceFileId: value.sourceFileId,
    startOffsetMs: value.startOffsetMs,
  };
}

export async function initiateRecordedUpload(
  projectId: string,
  input: { sizeBytes: number; contentType?: "audio/wav" | "audio/webm" },
  signal?: AbortSignal
): Promise<RecordedUpload> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/recorded-tracks/uploads`,
    {
      method: "POST",
      body: { contentType: input.contentType ?? "audio/wav", sizeBytes: input.sizeBytes },
      signal,
    }
  );
  return parseUpload(response);
}

export async function uploadRecordingBlob(
  upload: RecordedUpload,
  blob: Blob,
  signal?: AbortSignal
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(upload.uploadUrl, {
      method: upload.method,
      headers: upload.headers,
      body: blob,
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(
      0,
      "network_error",
      "The recording could not be uploaded. Check your connection."
    );
  }
  if (!response.ok) {
    throw new ApiError(response.status, "upload_failed", "The recording could not be uploaded.");
  }
}

export async function completeRecordedTrack(
  projectId: string,
  fileId: string,
  input: { name?: string; startOffsetMs?: number; checksumSha256?: string },
  signal?: AbortSignal
): Promise<RecordedTrack> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/recorded-tracks/${encodeURIComponent(fileId)}/complete`,
    { method: "POST", body: input, signal }
  );
  return parseTrack(response);
}

export async function uploadRecordingWaveform(
  fileId: string,
  waveform: WaveformPeaksPayload,
  signal?: AbortSignal
): Promise<void> {
  await authenticatedRequest<unknown>(`/api/files/${encodeURIComponent(fileId)}/waveform`, {
    method: "POST",
    body: waveform,
    signal,
  });
}

export async function updateRecordedTrack(
  trackId: string,
  update: RecordedTrackUpdate,
  signal?: AbortSignal
): Promise<RecordedTrack> {
  const response = await authenticatedRequest<unknown>(
    `/api/tracks/${encodeURIComponent(trackId)}`,
    {
      method: "PATCH",
      body: update,
      signal,
    }
  );
  return parseTrack(response);
}

export async function deleteRecordedTrack(trackId: string, signal?: AbortSignal): Promise<void> {
  await authenticatedRequest<unknown>(`/api/tracks/${encodeURIComponent(trackId)}`, {
    method: "DELETE",
    signal,
  });
}

type ParsedWav = {
  samples: Float32Array;
  sampleRate: number;
};

function parseWav(wav: ArrayBuffer): ParsedWav {
  const view = new DataView(wav);
  const readId = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
  if (wav.byteLength < 44 || readId(0) !== "RIFF" || readId(8) !== "WAVE") {
    throw new ApiError(400, "invalid_wav", "The recorded audio is not a valid WAV file.");
  }

  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;
  let offset = 12;
  while (offset + 8 <= wav.byteLength) {
    const id = readId(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === "data") {
      dataOffset = body;
      dataLength = Math.min(size, wav.byteLength - body);
      break;
    }
    offset = body + size + (size % 2);
  }

  const frames = channels > 0 ? Math.floor(dataLength / (2 * channels)) : 0;
  if (bitsPerSample !== 16 || channels <= 0 || sampleRate <= 0 || dataOffset < 0 || frames <= 0) {
    throw new ApiError(
      400,
      "invalid_wav",
      "The recorded audio is not a valid 16-bit PCM WAV file."
    );
  }

  const samples = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      sum += view.getInt16(dataOffset + (frame * channels + channel) * 2, true) / 0x8000;
    }
    samples[frame] = sum / channels;
  }
  return { samples, sampleRate };
}

/**
 * Computes normalized waveform peaks from a 16-bit PCM WAV buffer (the format
 * produced by the recording engine) without decoding it through Web Audio.
 */
export function computeWaveformPeaks(wav: ArrayBuffer, bucketCount = 1024): WaveformPeaksPayload {
  const { samples, sampleRate } = parseWav(wav);
  const frames = samples.length;
  const buckets = Math.max(1, Math.min(bucketCount, MAX_WAVEFORM_BUCKETS, frames));
  const peaks = new Array<number>(buckets).fill(0);
  for (let frame = 0; frame < frames; frame += 1) {
    const value = Math.abs(samples[frame]);
    const bucket = Math.min(buckets - 1, Math.floor((frame / frames) * buckets));
    if (value > peaks[bucket]) peaks[bucket] = value;
  }

  const maximum = Math.max(...peaks);
  const normalized = maximum > 0 ? peaks.map((peak) => Math.min(1, peak / maximum)) : peaks;
  return {
    version: 1,
    algorithm: "ffmpeg-mono-peak-v1",
    normalization: "global_peak",
    durationMs: Math.max(1, Math.round((frames / sampleRate) * 1000)),
    peaks: normalized,
  };
}

/**
 * Prepends silence so a take recorded at a playhead offset lines up with the
 * project timeline when played back. Returns a mono WAV.
 */
export function padWavWithSilence(wav: ArrayBuffer, silenceMs: number): Blob {
  const { samples, sampleRate } = parseWav(wav);
  const silenceFrames = Math.max(0, Math.round((silenceMs / 1000) * sampleRate));
  if (silenceFrames === 0) return new Blob([wav], { type: "audio/wav" });
  const padded = new Float32Array(samples.length + silenceFrames);
  padded.set(samples, silenceFrames);
  return encodeWav([padded], sampleRate);
}

export type SaveRecordingInput = {
  blob: Blob;
  startOffsetMs: number;
  name?: string;
};

/**
 * Uploads a take and registers it as a recorded track. The take is padded with
 * silence up to the playhead offset so it lines up with the project timeline on
 * playback. The waveform artifact is best effort: failing to store it must not
 * lose the take.
 */
export async function saveRecording(
  projectId: string,
  input: SaveRecordingInput,
  signal?: AbortSignal
): Promise<RecordedTrack> {
  const wav = await input.blob.arrayBuffer();
  const aligned = padWavWithSilence(wav, input.startOffsetMs);
  const upload = await initiateRecordedUpload(projectId, { sizeBytes: aligned.size }, signal);
  await uploadRecordingBlob(upload, aligned, signal);
  const track = await completeRecordedTrack(projectId, upload.fileId, { name: input.name }, signal);
  try {
    const alignedWav = await aligned.arrayBuffer();
    await uploadRecordingWaveform(upload.fileId, computeWaveformPeaks(alignedWav), signal);
  } catch {
    // Waveform is optional; the audio and the track are already stored.
  }
  return track;
}
