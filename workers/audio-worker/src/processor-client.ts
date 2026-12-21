import { UnrecoverableError } from "bullmq";
import {
  expectedStems,
  isStemKind,
  type SeparationModel,
  type StemKind,
} from "./separation-models.js";

const MAX_WAVEFORM_BYTES = 32 * 1024;
const MAX_WAVEFORM_PEAKS = 2048;

export type SeparationPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  model: SeparationModel;
};

export type ProcessedStem = {
  stemKind: StemKind;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validateOutput(
  value: unknown,
  payload: SeparationPayload,
  bucket: string
): ProcessorOutput {
  if (
    !isRecord(value) ||
    value.ok !== true ||
    value.jobId !== payload.jobId ||
    !isRecord(value.output)
  ) {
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

  const expected = expectedStems(payload.model);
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

    const expectedKey = `users/${payload.userId}/projects/${payload.projectId}/stems/${payload.jobId}/${stemKind}.wav`;
    if (candidate.objectKey !== expectedKey) {
      throw new UnrecoverableError(
        "Audio processor returned a stem outside the job storage prefix"
      );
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
    new Set(waveforms.map((waveform) => waveform.audioObjectKey)).size !==
      expectedAudioKeys.length ||
    !expectedAudioKeys.every((audioObjectKey) =>
      waveforms.some((waveform) => waveform.audioObjectKey === audioObjectKey)
    )
  ) {
    throw new UnrecoverableError(
      "Audio processor did not return waveform data for every audio file"
    );
  }

  return {
    model: payload.model,
    sourceObjectKey: payload.sourceObjectKey,
    stems,
    waveforms,
  };
}

export type TempoAnalysisPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
};

export type TempoMapEntry = {
  positionMs: number;
  bpm: number;
  timeSignatureNum?: number;
  timeSignatureDen?: number;
};

export type TempoAnalysisOutput = {
  bpm: number;
  timeSignatureNum: number;
  timeSignatureDen: number;
  beatOffsetMs: number;
  tempoMap: TempoMapEntry[];
  beatCount: number;
  durationMs: number;
  confidence: number;
};

export type ChordAnalysisPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  fileObjectId: string;
  stemKind: string | null;
  trackName: string;
};

export type ChordEvent = {
  startMs: number;
  endMs: number;
  label: string;
  confidence: number;
};

export type ChordAnalysisOutput = {
  model: string;
  tuning: number;
  chords: ChordEvent[];
  confidence: number;
  frames: number;
  durationMs: number;
};

export type LyricsWord = {
  startMs: number;
  endMs: number;
  text: string;
  probability: number;
};

export type LyricsSegment = {
  startMs: number;
  endMs: number;
  text: string;
  confidence: number;
  words: LyricsWord[];
};

export type LyricsAnalysisPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  vocalsObjectKey: string | null;
  sourceFileId: string;
};

export type LyricsAnalysisOutput = {
  model: string;
  language: string | null;
  segments: LyricsSegment[];
  text: string;
  durationMs: number;
  vocalsIsolated: boolean;
};

export type RenderExportPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  timelineVersionId: string;
  outputObjectKey: string;
  bucket: string;
  stems: Array<{
    name: string;
    objectKey: string;
    stemKind: string;
  }>;
  click: {
    bpm: number;
    timeSignatureNum: number;
    timeSignatureDen: number;
    durationMs: number;
    beatOffsetMs: number;
    timbre: string;
    subdivision: number;
    accent: boolean;
    countInBars: number;
  };
};

export type RenderExportOutput = {
  objectKey: string;
  bucket: string;
  sizeBytes: number;
  format: string;
};

const MAX_TEMPO_MAP_ENTRIES = 1000;

function validateTempoOutput(value: unknown, payload: TempoAnalysisPayload): TempoAnalysisOutput {
  if (
    !isRecord(value) ||
    value.ok !== true ||
    value.jobId !== payload.jobId ||
    !isRecord(value.output)
  ) {
    throw new UnrecoverableError("Audio processor returned an invalid tempo response");
  }

  const output = value.output;
  if (
    output.projectId !== payload.projectId ||
    output.sourceObjectKey !== payload.sourceObjectKey ||
    typeof output.bpm !== "number" ||
    !Number.isFinite(output.bpm) ||
    output.bpm < 40 ||
    output.bpm > 240 ||
    typeof output.timeSignatureNum !== "number" ||
    !Number.isInteger(output.timeSignatureNum) ||
    output.timeSignatureNum < 1 ||
    output.timeSignatureNum > 16 ||
    typeof output.timeSignatureDen !== "number" ||
    !Number.isInteger(output.timeSignatureDen) ||
    output.timeSignatureDen < 1 ||
    output.timeSignatureDen > 16 ||
    typeof output.beatOffsetMs !== "number" ||
    !Number.isInteger(output.beatOffsetMs) ||
    output.beatOffsetMs < -60_000 ||
    output.beatOffsetMs > 60_000 ||
    typeof output.beatCount !== "number" ||
    !Number.isInteger(output.beatCount) ||
    output.beatCount < 2 ||
    typeof output.durationMs !== "number" ||
    !Number.isInteger(output.durationMs) ||
    output.durationMs < 2000 ||
    typeof output.confidence !== "number" ||
    !Number.isFinite(output.confidence) ||
    output.confidence < 0 ||
    output.confidence > 1 ||
    !Array.isArray(output.tempoMap) ||
    output.tempoMap.length === 0 ||
    output.tempoMap.length > MAX_TEMPO_MAP_ENTRIES
  ) {
    throw new UnrecoverableError("Audio processor returned invalid tempo metadata");
  }

  const tempoMap: TempoMapEntry[] = output.tempoMap.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      typeof entry.positionMs !== "number" ||
      !Number.isInteger(entry.positionMs) ||
      entry.positionMs < 0 ||
      typeof entry.bpm !== "number" ||
      entry.bpm < 40 ||
      entry.bpm > 240 ||
      !(
        entry.timeSignatureNum === undefined ||
        (typeof entry.timeSignatureNum === "number" &&
          Number.isInteger(entry.timeSignatureNum) &&
          entry.timeSignatureNum >= 1 &&
          entry.timeSignatureNum <= 16)
      ) ||
      !(
        entry.timeSignatureDen === undefined ||
        (typeof entry.timeSignatureDen === "number" &&
          Number.isInteger(entry.timeSignatureDen) &&
          entry.timeSignatureDen >= 1 &&
          entry.timeSignatureDen <= 16)
      )
    ) {
      throw new UnrecoverableError("Audio processor returned invalid tempo map metadata");
    }
    return {
      positionMs: entry.positionMs,
      bpm: entry.bpm,
      ...(entry.timeSignatureNum !== undefined ? { timeSignatureNum: entry.timeSignatureNum } : {}),
      ...(entry.timeSignatureDen !== undefined ? { timeSignatureDen: entry.timeSignatureDen } : {}),
    };
  });

  return {
    bpm: output.bpm,
    timeSignatureNum: output.timeSignatureNum,
    timeSignatureDen: output.timeSignatureDen,
    beatOffsetMs: output.beatOffsetMs,
    tempoMap,
    beatCount: output.beatCount,
    durationMs: output.durationMs,
    confidence: output.confidence,
  };
}

const MAX_CHORD_EVENTS = 10000;

function validateChordOutput(value: unknown, payload: ChordAnalysisPayload): ChordAnalysisOutput {
  if (
    !isRecord(value) ||
    value.ok !== true ||
    value.jobId !== payload.jobId ||
    !isRecord(value.output)
  ) {
    throw new UnrecoverableError("Audio processor returned an invalid chord response");
  }
  const output = value.output;
  if (
    output.projectId !== payload.projectId ||
    output.sourceObjectKey !== payload.sourceObjectKey ||
    output.model !== "lv-chordia-onnx" ||
    typeof output.tuning !== "number" ||
    !Number.isFinite(output.tuning) ||
    output.tuning < -0.5 ||
    output.tuning > 0.5 ||
    typeof output.confidence !== "number" ||
    !Number.isFinite(output.confidence) ||
    output.confidence < 0 ||
    output.confidence > 1 ||
    typeof output.frames !== "number" ||
    !Number.isInteger(output.frames) ||
    output.frames <= 0 ||
    typeof output.durationMs !== "number" ||
    !Number.isInteger(output.durationMs) ||
    output.durationMs <= 0 ||
    !Array.isArray(output.chords) ||
    output.chords.length > MAX_CHORD_EVENTS
  ) {
    throw new UnrecoverableError("Audio processor returned invalid chord metadata");
  }

  let previousEnd = 0;
  const chords: ChordEvent[] = output.chords.map((event: unknown) => {
    if (
      !isRecord(event) ||
      typeof event.startMs !== "number" ||
      !Number.isInteger(event.startMs) ||
      event.startMs < previousEnd ||
      typeof event.endMs !== "number" ||
      !Number.isInteger(event.endMs) ||
      event.endMs <= event.startMs ||
      typeof event.label !== "string" ||
      event.label.length === 0 ||
      event.label.length > 64 ||
      typeof event.confidence !== "number" ||
      !Number.isFinite(event.confidence) ||
      event.confidence < 0 ||
      event.confidence > 1
    ) {
      throw new UnrecoverableError("Audio processor returned invalid chord event");
    }
    previousEnd = event.endMs;
    return {
      startMs: event.startMs,
      endMs: event.endMs,
      label: event.label,
      confidence: event.confidence,
    };
  });

  return {
    model: "lv-chordia-onnx",
    tuning: output.tuning,
    chords,
    confidence: output.confidence,
    frames: output.frames,
    durationMs: output.durationMs,
  };
}

const MAX_LYRICS_SEGMENTS = 5000;
const MAX_LYRICS_WORDS = 5000;

function validateLyricsOutput(
  value: unknown,
  payload: LyricsAnalysisPayload
): LyricsAnalysisOutput {
  if (
    !isRecord(value) ||
    value.ok !== true ||
    value.jobId !== payload.jobId ||
    !isRecord(value.output)
  ) {
    throw new UnrecoverableError("Audio processor returned an invalid lyrics response");
  }
  const output = value.output;
  if (
    output.projectId !== payload.projectId ||
    output.sourceObjectKey !== payload.sourceObjectKey ||
    typeof output.model !== "string" ||
    !(output.language === null || typeof output.language === "string") ||
    typeof output.text !== "string" ||
    typeof output.durationMs !== "number" ||
    !Number.isInteger(output.durationMs) ||
    output.durationMs < 0 ||
    typeof output.vocalsIsolated !== "boolean" ||
    !Array.isArray(output.segments) ||
    output.segments.length > MAX_LYRICS_SEGMENTS
  ) {
    throw new UnrecoverableError("Audio processor returned invalid lyrics metadata");
  }

  let previousEnd = 0;
  const segments: LyricsSegment[] = output.segments.map((segment: unknown) => {
    if (
      !isRecord(segment) ||
      typeof segment.startMs !== "number" ||
      !Number.isInteger(segment.startMs) ||
      segment.startMs < previousEnd ||
      typeof segment.endMs !== "number" ||
      !Number.isInteger(segment.endMs) ||
      segment.endMs < segment.startMs ||
      typeof segment.text !== "string" ||
      segment.text.length > 5000 ||
      typeof segment.confidence !== "number" ||
      !Number.isFinite(segment.confidence) ||
      segment.confidence < 0 ||
      segment.confidence > 1 ||
      !Array.isArray(segment.words) ||
      segment.words.length > MAX_LYRICS_WORDS
    ) {
      throw new UnrecoverableError("Audio processor returned invalid lyrics segment");
    }
    previousEnd = segment.endMs;
    let previousWordEnd = segment.startMs;
    const words: LyricsWord[] = segment.words.map((word: unknown) => {
      if (
        !isRecord(word) ||
        typeof word.startMs !== "number" ||
        !Number.isInteger(word.startMs) ||
        word.startMs < previousWordEnd ||
        typeof word.endMs !== "number" ||
        !Number.isInteger(word.endMs) ||
        word.endMs < word.startMs ||
        typeof word.text !== "string" ||
        word.text.length === 0 ||
        word.text.length > 200 ||
        typeof word.probability !== "number" ||
        !Number.isFinite(word.probability) ||
        word.probability < 0 ||
        word.probability > 1
      ) {
        throw new UnrecoverableError("Audio processor returned invalid lyrics word");
      }
      previousWordEnd = word.endMs;
      return {
        startMs: word.startMs,
        endMs: word.endMs,
        text: word.text,
        probability: word.probability,
      };
    });
    return {
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.text,
      confidence: segment.confidence,
      words,
    };
  });

  return {
    model: output.model,
    language: output.language,
    segments,
    text: output.text,
    durationMs: output.durationMs,
    vocalsIsolated: output.vocalsIsolated,
  };
}

async function postToProcessor(
  path: string,
  payload: unknown,
  options: { url: string; token: string; timeoutMs: number }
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
    throw new Error(`Audio processor request failed: ${message}`, { cause: error });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (!response.ok && response.status >= 400 && response.status < 500) {
      throw new UnrecoverableError(
        `Audio processor rejected the request (HTTP ${response.status})`
      );
    }
    throw new Error(`Audio processor returned invalid JSON (HTTP ${response.status})`);
  }

  if (!response.ok) {
    const errorMessage =
      isRecord(body) && typeof body.errorMessage === "string"
        ? body.errorMessage
        : `Audio processor request failed (HTTP ${response.status})`;
    if (
      response.status >= 400 &&
      response.status < 500 &&
      ![408, 425, 429].includes(response.status)
    ) {
      throw new UnrecoverableError(errorMessage);
    }
    throw new Error(errorMessage);
  }

  return body;
}

export async function requestAudioProcessor(
  payload: SeparationPayload,
  options: { url: string; token: string; timeoutMs: number; bucket: string }
): Promise<ProcessorOutput> {
  const body = await postToProcessor("/v1/jobs/separate", payload, options);
  return validateOutput(body, payload, options.bucket);
}

export async function requestTempoAnalysis(
  payload: TempoAnalysisPayload,
  options: { url: string; token: string; timeoutMs: number }
): Promise<TempoAnalysisOutput> {
  const body = await postToProcessor("/v1/analyze/tempo", payload, options);
  return validateTempoOutput(body, payload);
}

export async function requestChordAnalysis(
  payload: ChordAnalysisPayload,
  options: { url: string; token: string; timeoutMs: number }
): Promise<ChordAnalysisOutput> {
  const body = await postToProcessor("/v1/analyze/chords", payload, options);
  return validateChordOutput(body, payload);
}

export async function requestLyricsAnalysis(
  payload: LyricsAnalysisPayload,
  options: { url: string; token: string; timeoutMs: number }
): Promise<LyricsAnalysisOutput> {
  const body = await postToProcessor("/v1/analyze/lyrics", payload, options);
  return validateLyricsOutput(body, payload);
}

export async function requestRenderExport(
  payload: RenderExportPayload,
  options: { url: string; token: string; timeoutMs: number }
): Promise<RenderExportOutput> {
  const body = await postToProcessor("/v1/render/export", payload, options);
  if (
    !isRecord(body) ||
    body.ok !== true ||
    body.jobId !== payload.jobId ||
    !isRecord(body.output)
  ) {
    throw new UnrecoverableError("Audio processor returned an invalid export response");
  }
  const output = body.output;
  if (
    typeof output.objectKey !== "string" ||
    typeof output.bucket !== "string" ||
    typeof output.sizeBytes !== "number" ||
    !Number.isSafeInteger(output.sizeBytes) ||
    output.sizeBytes <= 0 ||
    typeof output.format !== "string"
  ) {
    throw new UnrecoverableError("Audio processor returned invalid export metadata");
  }
  return {
    objectKey: output.objectKey,
    bucket: output.bucket,
    sizeBytes: output.sizeBytes,
    format: output.format,
  };
}
