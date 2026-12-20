import { ApiError, errorMessage } from "./api";
import { authenticatedRequest } from "./auth";

export const MAX_AUDIO_FILE_BYTES = 100 * 1024 * 1024;
export const AUDIO_FILE_EXTENSIONS = [".wav", ".mp3", ".flac", ".m4a", ".aac", ".ogg"] as const;
export const SEPARATION_MODELS = [
  { value: "2stems", label: "2 stems", description: "Vocals and accompaniment" },
  { value: "4stems", label: "4 stems", description: "Vocals, drums, bass, and other" },
  { value: "5stems", label: "5 stems", description: "Vocals, drums, bass, piano, and other" },
] as const;

export type SeparationModel = (typeof SEPARATION_MODELS)[number]["value"];
export type SeparationJobStatus = "queued" | "running" | "succeeded" | "failed";
export type StemKind = "vocals" | "drums" | "bass" | "piano" | "other";

export type UploadTicket = {
  fileId: string;
  uploadUrl: string;
  method: "PUT";
  headers: Record<string, string>;
};

export type SeparationJob = {
  id: string;
  projectId: string;
  type: string;
  status: SeparationJobStatus;
  model: SeparationModel | null;
  errorMessage: string | null;
  stems: SeparationStem[];
};

export type SeparationStem = {
  fileObjectId: string;
  stemKind: StemKind;
  name: string;
  sizeBytes: number;
};

const jobStatuses: SeparationJobStatus[] = ["queued", "running", "succeeded", "failed"];
const allowedAudioExtensions: readonly string[] = AUDIO_FILE_EXTENSIONS;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string");
}

function isJobStatus(value: unknown): value is SeparationJobStatus {
  return jobStatuses.some((status) => status === value);
}

function isSeparationModel(value: unknown): value is SeparationModel {
  return typeof value === "string" && SEPARATION_MODELS.some((model) => model.value === value);
}

function isStemKind(value: unknown): value is StemKind {
  return (
    value === "vocals" ||
    value === "drums" ||
    value === "bass" ||
    value === "piano" ||
    value === "other"
  );
}

function parseUploadTicket(value: unknown): UploadTicket {
  if (
    !isRecord(value) ||
    typeof value.fileId !== "string" ||
    typeof value.uploadUrl !== "string" ||
    value.method !== "PUT" ||
    !isStringRecord(value.headers)
  ) {
    throw new ApiError(
      502,
      "invalid_upload_response",
      "The API returned an invalid upload instruction."
    );
  }

  let url: URL;
  try {
    url = new URL(value.uploadUrl);
  } catch {
    throw new ApiError(
      502,
      "invalid_upload_response",
      "The API returned an invalid upload address."
    );
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    throw new ApiError(
      502,
      "invalid_upload_response",
      "The API returned an invalid upload address."
    );
  }

  return {
    fileId: value.fileId,
    uploadUrl: url.toString(),
    method: "PUT",
    headers: value.headers,
  };
}

function parseJob(value: unknown): SeparationJob {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.projectId !== "string" ||
    typeof value.type !== "string" ||
    !isJobStatus(value.status) ||
    !(value.errorMessage === null || typeof value.errorMessage === "string")
  ) {
    throw new ApiError(502, "invalid_job_response", "The API returned an invalid separation job.");
  }

  const model =
    isRecord(value.input) && isSeparationModel(value.input.model) ? value.input.model : null;
  if (
    value.output !== null &&
    value.output !== undefined &&
    (!isRecord(value.output) || ("stems" in value.output && !Array.isArray(value.output.stems)))
  ) {
    throw new ApiError(
      502,
      "invalid_job_response",
      "The API returned invalid separation output metadata."
    );
  }
  const outputStems =
    isRecord(value.output) && Array.isArray(value.output.stems) ? value.output.stems : [];
  const stemKinds = new Set<StemKind>();
  const stems = outputStems.map((candidate): SeparationStem => {
    if (
      !isRecord(candidate) ||
      typeof candidate.fileObjectId !== "string" ||
      !candidate.fileObjectId ||
      !isStemKind(candidate.stemKind) ||
      stemKinds.has(candidate.stemKind) ||
      typeof candidate.name !== "string" ||
      typeof candidate.sizeBytes !== "number" ||
      !Number.isSafeInteger(candidate.sizeBytes) ||
      candidate.sizeBytes <= 0
    ) {
      throw new ApiError(
        502,
        "invalid_job_response",
        "The API returned invalid separation stem metadata."
      );
    }

    stemKinds.add(candidate.stemKind);
    return {
      fileObjectId: candidate.fileObjectId,
      stemKind: candidate.stemKind,
      name: candidate.name,
      sizeBytes: candidate.sizeBytes,
    };
  });

  return {
    id: value.id,
    projectId: value.projectId,
    type: value.type,
    status: value.status,
    model,
    errorMessage: value.errorMessage,
    stems,
  };
}

export function validateAudioFile(file: Pick<File, "name" | "size" | "type">): string | null {
  if (file.size <= 0) return "Choose an audio file that is not empty.";
  if (file.size > MAX_AUDIO_FILE_BYTES) return "This file is larger than the 100 MB limit.";

  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!allowedAudioExtensions.includes(extension)) {
    return "Choose a WAV, MP3, FLAC, M4A, AAC, or OGG audio file.";
  }
  if (file.type && !file.type.startsWith("audio/") && file.type !== "application/octet-stream") {
    return "The selected file is not recognized as audio.";
  }

  return null;
}

export async function createUploadTicket(file: File, signal?: AbortSignal): Promise<UploadTicket> {
  const validationError = validateAudioFile(file);
  if (validationError) throw new ApiError(400, "invalid_audio_file", validationError);

  const response = await authenticatedRequest<unknown>("/api/uploads/source", {
    method: "POST",
    body: {
      fileName: file.name,
      contentType: file.type || "application/octet-stream",
      sizeBytes: file.size,
    },
    signal,
  });
  return parseUploadTicket(response);
}

export async function transferAudioFile(
  file: File,
  ticket: UploadTicket,
  signal?: AbortSignal
): Promise<void> {
  try {
    const response = await fetch(ticket.uploadUrl, {
      method: ticket.method,
      headers: ticket.headers,
      body: file,
      credentials: "omit",
      signal,
    });
    if (!response.ok) {
      throw new ApiError(
        response.status,
        "source_upload_failed",
        `Storage rejected the upload (HTTP ${response.status}). Retry the upload or start a new one.`
      );
    }
  } catch (error) {
    if (
      error instanceof ApiError ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      throw error;
    }
    throw new ApiError(
      0,
      "source_upload_failed",
      "The audio upload was interrupted. Check your connection and retry the upload."
    );
  }
}

export async function completeAudioUpload(fileId: string, signal?: AbortSignal): Promise<void> {
  const response = await authenticatedRequest<unknown>(
    `/api/uploads/${encodeURIComponent(fileId)}/complete`,
    { method: "POST", body: {}, signal }
  );
  if (!isRecord(response) || response.status !== "uploaded") {
    throw new ApiError(
      502,
      "invalid_upload_response",
      "The API did not confirm the uploaded audio file."
    );
  }
}

export async function createProject(
  name: string,
  fileId: string,
  signal?: AbortSignal
): Promise<{ id: string }> {
  const response = await authenticatedRequest<unknown>("/api/projects", {
    method: "POST",
    body: { name, fileId },
    signal,
  });
  if (!isRecord(response) || typeof response.id !== "string") {
    throw new ApiError(502, "invalid_project_response", "The API returned an invalid project.");
  }
  return { id: response.id };
}

export async function createSeparationJob(
  projectId: string,
  model: SeparationModel,
  signal?: AbortSignal
): Promise<SeparationJob> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/separation-jobs`,
    { method: "POST", body: { model }, signal }
  );
  return parseJob(response);
}

export async function getSeparationJob(
  jobId: string,
  signal?: AbortSignal
): Promise<SeparationJob> {
  const response = await authenticatedRequest<unknown>(`/api/jobs/${encodeURIComponent(jobId)}`, {
    signal,
  });
  return parseJob(response);
}

export async function listProjectSeparationJobs(
  projectId: string,
  signal?: AbortSignal
): Promise<SeparationJob[]> {
  const response = await authenticatedRequest<unknown>(
    `/api/projects/${encodeURIComponent(projectId)}/jobs`,
    { signal }
  );
  if (!isRecord(response) || !Array.isArray(response.items)) {
    throw new ApiError(
      502,
      "invalid_job_response",
      "The API returned an invalid project job list."
    );
  }

  const jobs = response.items.map(parseJob);
  if (jobs.some((job) => job.projectId !== projectId)) {
    throw new ApiError(
      502,
      "invalid_job_response",
      "The API returned a job for a different project."
    );
  }
  return jobs;
}

export async function findResumableSeparationJob(
  projectId: string,
  model: SeparationModel,
  signal?: AbortSignal
): Promise<SeparationJob | null> {
  const jobs = await listProjectSeparationJobs(projectId, signal);
  return (
    jobs.find(
      (candidate) =>
        candidate.type === "separate" &&
        candidate.projectId === projectId &&
        candidate.model === model &&
        candidate.status !== "failed"
    ) ?? null
  );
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

export async function pollSeparationJob(
  jobId: string,
  options: {
    signal?: AbortSignal;
    intervalMs?: number;
    readJob?: (id: string, signal?: AbortSignal) => Promise<SeparationJob>;
    pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
    onUpdate?: (job: SeparationJob) => void;
  } = {}
): Promise<SeparationJob> {
  const readJob = options.readJob ?? getSeparationJob;
  const pause = options.pause ?? wait;
  const intervalMs = options.intervalMs ?? 2_000;

  while (true) {
    if (options.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }

    const job = await readJob(jobId, options.signal);
    options.onUpdate?.(job);
    if (job.status === "succeeded" || job.status === "failed") return job;
    await pause(intervalMs, options.signal);
  }
}

export function separationErrorMessage(error: unknown): string {
  return errorMessage(
    error,
    "The separation could not be completed. Check your connection and try again."
  );
}
