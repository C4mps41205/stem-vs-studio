import { UnrecoverableError } from "bullmq";

const MAX_WAVEFORM_BYTES = 32 * 1024;
const MAX_WAVEFORM_PEAKS = 2048;
const MAX_TRANSCRIPT_SEGMENTS = 10_000;
const MAX_TRANSCRIPT_TEXT_LENGTH = 50_000;
const MAX_TRANSCRIPT_SEGMENT_TEXT_LENGTH = 2_000;
const MAX_TRANSCRIPT_LANGUAGE_LENGTH = 35;

export type SeparationPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  model: "2stems" | "4stems" | "5stems";
};

export type ProcessedStem = {
  stemKind: "vocals" | "drums" | "bass" | "piano" | "other";
  name: string;
  objectKey: string;
  bucket: string;
  sizeBytes: number;
  mimeType: "audio/wav";
};

export type ProcessedWaveform = {
  audioObjectKey: string;
  objectKey: string;
  bucket: string;
  sizeBytes: number;
  mimeType: "application/json";
  version: 1;
  algorithm: "ffmpeg-mono-peak-v1";
  normalization: "global_peak";
  durationMs: number;
  peakCount: number;
};

export type ProcessorOutput = {
  model: SeparationPayload["model"];
  sourceObjectKey: string;
  stems: ProcessedStem[];
  waveforms: ProcessedWaveform[];
};

export type TranscriptionPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  vocalsObjectKey: string | null;
};

export type TranscriptionSegment = {
  startMs: number;
  endMs: number;
  text: string;
};

export type TranscriptionOutput = {
  language: string | null;
  segments: TranscriptionSegment[];
  text: string;
};

export type AudioJobPayload = SeparationPayload | TranscriptionPayload;

const expectedStems: Record<SeparationPayload["model"], ProcessedStem["stemKind"][]> = {
  "2stems": ["vocals", "other"],
  "4stems": ["vocals", "drums", "bass", "other"],
  "5stems": ["vocals", "drums", "bass", "piano", "other"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStemKind(value: unknown): value is ProcessedStem["stemKind"] {
  return value === "vocals" || value === "drums" || value === "bass" || value === "piano" || value === "other";
}

function validateOutput(value: unknown, payload: SeparationPayload, bucket: string): ProcessorOutput {
  if (!isRecord(value) || value.ok !== true || value.jobId !== payload.jobId || !isRecord(value.output)) {
    throw new UnrecoverableError("Audio processor returned an invalid response");
  }

  const output = value.output;
  if (
    output.model !== payload.model ||
    output.sourceObjectKey !== payload.sourceObjectKey ||
    !Array.isArray(output.stems) ||
    !Array.isArray(output.waveforms)
  ) {
    throw new UnrecoverableError("Audio processor response does not match the requested job");
  }

  const expected = expectedStems[payload.model];
  const stems: ProcessedStem[] = [];
  for (const candidate of output.stems) {
    if (!isRecord(candidate)) {
      throw new UnrecoverableError("Audio processor returned invalid stem metadata");
    }

    const stemKind = candidate.stemKind;
    const sizeBytes = candidate.sizeBytes;
    if (
      !isStemKind(stemKind) ||
      !expected.includes(stemKind) ||
      typeof candidate.name !== "string" ||
      typeof candidate.objectKey !== "string" ||
      candidate.bucket !== bucket ||
      typeof sizeBytes !== "number" ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      candidate.mimeType !== "audio/wav"
    ) {
      throw new UnrecoverableError("Audio processor returned invalid stem metadata");
    }

    const expectedKey =
      `users/${payload.userId}/projects/${payload.projectId}/stems/${payload.jobId}/${stemKind}.wav`;
    if (candidate.objectKey !== expectedKey) {
      throw new UnrecoverableError("Audio processor returned a stem outside the job storage prefix");
    }

    stems.push({
      stemKind,
      name: candidate.name,
      objectKey: candidate.objectKey,
      bucket,
      sizeBytes,
      mimeType: "audio/wav",
    });
  }

  if (
    stems.length !== expected.length ||
    new Set(stems.map((stem) => stem.stemKind)).size !== expected.length ||
    !expected.every((stemKind) => stems.some((stem) => stem.stemKind === stemKind))
  ) {
    throw new UnrecoverableError(`Audio processor did not return all ${payload.model} stems`);
  }

  const expectedAudioKeys = [payload.sourceObjectKey, ...stems.map((stem) => stem.objectKey)];
  const waveforms: ProcessedWaveform[] = [];
  for (const candidate of output.waveforms) {
    if (!isRecord(candidate)) {
      throw new UnrecoverableError("Audio processor returned invalid waveform metadata");
    }

    const sizeBytes = candidate.sizeBytes;
    const durationMs = candidate.durationMs;
    const peakCount = candidate.peakCount;
    if (
      typeof candidate.audioObjectKey !== "string" ||
      !expectedAudioKeys.includes(candidate.audioObjectKey) ||
      candidate.objectKey !== `${candidate.audioObjectKey}.waveform-v1.json` ||
      candidate.bucket !== bucket ||
      typeof sizeBytes !== "number" ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      sizeBytes > MAX_WAVEFORM_BYTES ||
      candidate.mimeType !== "application/json" ||
      candidate.version !== 1 ||
      candidate.algorithm !== "ffmpeg-mono-peak-v1" ||
      candidate.normalization !== "global_peak" ||
      typeof durationMs !== "number" ||
      !Number.isSafeInteger(durationMs) ||
      durationMs <= 0 ||
      typeof peakCount !== "number" ||
      !Number.isSafeInteger(peakCount) ||
      peakCount <= 0 ||
      peakCount > MAX_WAVEFORM_PEAKS
    ) {
      throw new UnrecoverableError("Audio processor returned invalid waveform metadata");
    }

    waveforms.push({
      audioObjectKey: candidate.audioObjectKey,
      objectKey: candidate.objectKey,
      bucket,
      sizeBytes,
      mimeType: "application/json",
      version: 1,
      algorithm: "ffmpeg-mono-peak-v1",
      normalization: "global_peak",
      durationMs,
      peakCount,
    });
  }

  if (
    waveforms.length !== expectedAudioKeys.length ||
    new Set(waveforms.map((waveform) => waveform.audioObjectKey)).size !== expectedAudioKeys.length ||
    !expectedAudioKeys.every((audioObjectKey) =>
      waveforms.some((waveform) => waveform.audioObjectKey === audioObjectKey),
    )
  ) {
    throw new UnrecoverableError("Audio processor did not return waveform data for every audio file");
  }

  return {
    model: payload.model,
    sourceObjectKey: payload.sourceObjectKey,
    stems,
    waveforms,
  };
}

function validateTranscriptionOutput(
  value: unknown,
  payload: TranscriptionPayload,
): TranscriptionOutput {
  if (!isRecord(value) || value.ok !== true || value.jobId !== payload.jobId || !isRecord(value.output)) {
    throw new UnrecoverableError("Audio processor returned an invalid transcription response");
  }

  const output = value.output;
  if (
    output.language !== null &&
    (typeof output.language !== "string" ||
      output.language.trim().length === 0 ||
      output.language.length > MAX_TRANSCRIPT_LANGUAGE_LENGTH)
  ) {
    throw new UnrecoverableError("Audio processor returned an invalid transcription language");
  }
  if (
    typeof output.text !== "string" ||
    output.text.length > MAX_TRANSCRIPT_TEXT_LENGTH
  ) {
    throw new UnrecoverableError("Audio processor returned invalid transcription text");
  }
  if (!Array.isArray(output.segments) || output.segments.length > MAX_TRANSCRIPT_SEGMENTS) {
    throw new UnrecoverableError("Audio processor returned invalid transcription segments");
  }

  const segments: TranscriptionSegment[] = [];
  for (const candidate of output.segments) {
    if (!isRecord(candidate)) {
      throw new UnrecoverableError("Audio processor returned invalid transcription segments");
    }
    const { startMs, endMs, text } = candidate;
    if (
      typeof startMs !== "number" ||
      !Number.isSafeInteger(startMs) ||
      startMs < 0 ||
      typeof endMs !== "number" ||
      !Number.isSafeInteger(endMs) ||
      endMs < startMs ||
      typeof text !== "string" ||
      text.trim().length === 0 ||
      text.length > MAX_TRANSCRIPT_SEGMENT_TEXT_LENGTH
    ) {
      throw new UnrecoverableError("Audio processor returned invalid transcription segments");
    }
    segments.push({ startMs, endMs, text: text.trim() });
  }

  if (segments.length > 0 && output.text.trim().length === 0) {
    throw new UnrecoverableError("Audio processor returned transcription text without content");
  }

  return {
    language: typeof output.language === "string" ? output.language.trim() : null,
    segments,
    text: output.text.trim(),
  };
}

async function postProcessor(
  path: string,
  payload: unknown,
  options: { url: string; token: string; timeoutMs: number },
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(new URL(path, options.url), {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Audio processor request failed: ${message}`);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (!response.ok && response.status >= 400 && response.status < 500) {
      throw new UnrecoverableError(`Audio processor rejected the request (HTTP ${response.status})`);
    }
    throw new Error(`Audio processor returned invalid JSON (HTTP ${response.status})`);
  }

  if (!response.ok) {
    const errorMessage =
      isRecord(body) && typeof body.errorMessage === "string"
        ? body.errorMessage
        : `Audio processor request failed (HTTP ${response.status})`;
    if (response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status)) {
      throw new UnrecoverableError(errorMessage);
    }
    throw new Error(errorMessage);
  }

  return body;
}

export async function requestAudioProcessor(
  payload: SeparationPayload,
  options: { url: string; token: string; timeoutMs: number; bucket: string },
): Promise<ProcessorOutput> {
  const body = await postProcessor("/v1/jobs/separate", payload, options);
  return validateOutput(body, payload, options.bucket);
}

export async function requestTranscription(
  payload: TranscriptionPayload,
  options: { url: string; token: string; timeoutMs: number },
): Promise<TranscriptionOutput> {
  const body = await postProcessor("/v1/jobs/transcribe", payload, options);
  return validateTranscriptionOutput(body, payload);
}
