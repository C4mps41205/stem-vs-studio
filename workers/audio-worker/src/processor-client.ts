import { UnrecoverableError } from "bullmq";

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

export type ProcessorOutput = {
  model: SeparationPayload["model"];
  sourceObjectKey: string;
  stems: ProcessedStem[];
};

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
    !Array.isArray(output.stems)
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

  return {
    model: payload.model,
    sourceObjectKey: payload.sourceObjectKey,
    stems,
  };
}

export async function requestAudioProcessor(
  payload: SeparationPayload,
  options: { url: string; token: string; timeoutMs: number; bucket: string },
): Promise<ProcessorOutput> {
  let response: Response;
  try {
    response = await fetch(new URL("/v1/jobs/separate", options.url), {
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

  return validateOutput(body, payload, options.bucket);
}
