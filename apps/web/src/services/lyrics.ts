import { ApiError } from "./api";
import { authenticatedRequest } from "./auth";

export type LyricsSource = "manual" | "ai";
export type LyricsJobStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";

export type LyricsWord = {
  startMs: number;
  endMs?: number;
  text: string;
  probability?: number;
};

export type LyricsSegment = {
  startMs: number;
  endMs?: number;
  text: string;
  confidence?: number;
  words?: LyricsWord[];
};

export type LyricsDocument = {
  content: string;
  language: string | null;
  source: LyricsSource;
  segments: LyricsSegment[];
  sourceFileId: string | null;
  vocalsFileId: string | null;
  separationModel: string | null;
  analysisModel: string | null;
};

export type LyricsJob = {
  id: string;
  projectId: string;
  type: "transcribe_lyrics";
  status: LyricsJobStatus;
  errorMessage: string | null;
};

export type SaveLyricsInput = {
  content: string;
  language?: string;
  segments?: LyricsSegment[];
};

export type PollLyricsJobOptions = {
  signal?: AbortSignal;
  intervalMs?: number;
  timeoutMs?: number;
  readJob?: (jobId: string, signal?: AbortSignal) => Promise<LyricsJob>;
  pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onUpdate?: (job: LyricsJob) => void;
};

const jobStatuses: LyricsJobStatus[] = ["queued", "running", "succeeded", "failed", "canceled"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isJobStatus(value: unknown): value is LyricsJobStatus {
  return jobStatuses.some((status) => status === value);
}

function parseWord(value: unknown): LyricsWord {
  if (
    !isRecord(value) ||
    typeof value.startMs !== "number" ||
    !Number.isSafeInteger(value.startMs) ||
    value.startMs < 0 ||
    !(
      value.endMs === undefined ||
      (typeof value.endMs === "number" && Number.isSafeInteger(value.endMs))
    ) ||
    typeof value.text !== "string" ||
    value.text.length === 0 ||
    !(
      value.probability === undefined ||
      (typeof value.probability === "number" && value.probability >= 0 && value.probability <= 1)
    )
  ) {
    throw new ApiError(502, "invalid_lyrics_response", "The API returned an invalid lyrics word.");
  }
  if (typeof value.endMs === "number" && value.endMs < value.startMs) {
    throw new ApiError(502, "invalid_lyrics_response", "The API returned an invalid lyrics word.");
  }
  return {
    startMs: value.startMs,
    ...(typeof value.endMs === "number" ? { endMs: value.endMs } : {}),
    text: value.text,
    ...(typeof value.probability === "number" ? { probability: value.probability } : {}),
  };
}

function parseSegment(value: unknown): LyricsSegment {
  if (
    !isRecord(value) ||
    typeof value.startMs !== "number" ||
    !Number.isSafeInteger(value.startMs) ||
    value.startMs < 0 ||
    !(
      value.endMs === undefined ||
      (typeof value.endMs === "number" && Number.isSafeInteger(value.endMs))
    ) ||
    typeof value.text !== "string" ||
    !(
      value.confidence === undefined ||
      (typeof value.confidence === "number" && value.confidence >= 0 && value.confidence <= 1)
    ) ||
    !(value.words === undefined || Array.isArray(value.words))
  ) {
    throw new ApiError(
      502,
      "invalid_lyrics_response",
      "The API returned an invalid lyrics segment."
    );
  }
  if (typeof value.endMs === "number" && value.endMs < value.startMs) {
    throw new ApiError(
      502,
      "invalid_lyrics_response",
      "The API returned an invalid lyrics segment."
    );
  }
  return {
    startMs: value.startMs,
    ...(typeof value.endMs === "number" ? { endMs: value.endMs } : {}),
    text: value.text,
    ...(typeof value.confidence === "number" ? { confidence: value.confidence } : {}),
    ...(Array.isArray(value.words) ? { words: value.words.map(parseWord) } : {}),
  };
}

function parseLyricsDocument(value: unknown): LyricsDocument {
  if (
    !isRecord(value) ||
    typeof value.content !== "string" ||
    !(value.language === null || typeof value.language === "string") ||
    (value.source !== "manual" && value.source !== "ai") ||
    !Array.isArray(value.segments) ||
    !(value.sourceFileId === null || typeof value.sourceFileId === "string") ||
    !(value.vocalsFileId === null || typeof value.vocalsFileId === "string") ||
    !(value.separationModel === null || typeof value.separationModel === "string") ||
    !(value.analysisModel === null || typeof value.analysisModel === "string")
  ) {
    throw new ApiError(502, "invalid_lyrics_response", "The API returned invalid lyrics.");
  }

  return {
    content: value.content,
    language: value.language,
    source: value.source,
    segments: value.segments.map(parseSegment),
    sourceFileId: value.sourceFileId,
    vocalsFileId: value.vocalsFileId,
    separationModel: value.separationModel,
    analysisModel: value.analysisModel,
  };
}

function parseJob(value: unknown): LyricsJob {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.projectId !== "string" ||
    value.type !== "transcribe_lyrics" ||
    !isJobStatus(value.status) ||
    !(value.errorMessage === null || typeof value.errorMessage === "string")
  ) {
    throw new ApiError(502, "invalid_job_response", "The API returned an invalid lyrics job.");
  }

  return {
    id: value.id,
    projectId: value.projectId,
    type: "transcribe_lyrics",
    status: value.status,
    errorMessage: value.errorMessage,
  };
}

export async function getProjectLyrics(
  projectId: string,
  signal?: AbortSignal
): Promise<LyricsDocument> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/lyrics`,
    { signal }
  );
  return parseLyricsDocument(response);
}

export async function saveProjectLyrics(
  projectId: string,
  input: SaveLyricsInput,
  signal?: AbortSignal
): Promise<LyricsDocument> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/lyrics`,
    { method: "PUT", body: input, signal }
  );
  return parseLyricsDocument(response);
}

export async function transcribeProjectLyrics(
  projectId: string,
  signal?: AbortSignal
): Promise<LyricsJob> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/lyrics-analysis`,
    { method: "POST", signal }
  );
  return parseJob(response);
}

export async function getLyricsJob(jobId: string, signal?: AbortSignal): Promise<LyricsJob> {
  const response = await authenticatedRequest<unknown>(`/api/jobs/${encodeURIComponent(jobId)}`, {
    signal,
  });
  return parseJob(response);
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The operation was aborted.", "AbortError"));
      return;
    }
    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function pollLyricsJob(
  jobId: string,
  options: PollLyricsJobOptions = {}
): Promise<LyricsJob> {
  const readJob = options.readJob ?? getLyricsJob;
  const pause = options.pause ?? wait;
  const intervalMs = options.intervalMs ?? 2_500;
  const timeoutMs = options.timeoutMs ?? 15 * 60_000;

  const maxAttempts = Math.max(1, Math.ceil(timeoutMs / intervalMs));
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }
    const job = await readJob(jobId, options.signal);
    options.onUpdate?.(job);
    if (["succeeded", "failed", "canceled"].includes(job.status)) return job;
    if (attempt < maxAttempts - 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await pause(Math.min(intervalMs, remaining), options.signal);
    }
  }
  throw new ApiError(
    408,
    "lyrics_job_timeout",
    "The lyrics transcription is taking longer than expected. Check back in a moment."
  );
}
