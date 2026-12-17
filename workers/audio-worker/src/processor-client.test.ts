import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { UnrecoverableError } from "bullmq";
import { requestAudioProcessor, type SeparationPayload } from "./processor-client.js";

const payload: SeparationPayload = {
  jobId: "job-id",
  projectId: "project-id",
  userId: "user-id",
  sourceObjectKey: "users/user-id/uploads/source.wav",
  model: "2stems",
};

const validResponse = {
  ok: true,
  jobId: payload.jobId,
  output: {
    model: "2stems",
    sourceObjectKey: payload.sourceObjectKey,
    stems: [
      {
        stemKind: "vocals",
        name: "Vocals",
        objectKey: "users/user-id/projects/project-id/stems/job-id/vocals.wav",
        bucket: "stem-vs-studio",
        sizeBytes: 120,
        mimeType: "audio/wav",
      },
      {
        stemKind: "other",
        name: "Accompaniment",
        objectKey: "users/user-id/projects/project-id/stems/job-id/other.wav",
        bucket: "stem-vs-studio",
        sizeBytes: 240,
        mimeType: "audio/wav",
      },
    ],
  },
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("sends a private processor request and accepts valid stem metadata", async () => {
  let request: Request | undefined;
  globalThis.fetch = (async (input, init) => {
    request = new Request(input, init);
    return Response.json(validResponse);
  }) as typeof fetch;

  const result = await requestAudioProcessor(payload, {
    url: "http://audio-processor:8000",
    token: "test-token",
    timeoutMs: 1000,
    bucket: "stem-vs-studio",
  });

  assert.equal(request?.url, "http://audio-processor:8000/v1/jobs/separate");
  assert.equal(request?.headers.get("authorization"), "Bearer test-token");
  assert.equal(result.stems.length, 2);
});

test("rejects incomplete or out-of-scope processor output without retrying", async () => {
  globalThis.fetch = (async () => Response.json({
    ...validResponse,
    output: { ...validResponse.output, stems: [validResponse.output.stems[0]] },
  })) as typeof fetch;

  await assert.rejects(
    requestAudioProcessor(payload, {
      url: "http://audio-processor:8000",
      token: "test-token",
      timeoutMs: 1000,
      bucket: "stem-vs-studio",
    }),
    UnrecoverableError,
  );
});

test("retries transient processor errors and treats request validation as permanent", async () => {
  globalThis.fetch = (async () => Response.json(
    { errorCode: "processor_failed", errorMessage: "temporary failure" },
    { status: 503 },
  )) as typeof fetch;
  await assert.rejects(
    requestAudioProcessor(payload, {
      url: "http://audio-processor:8000",
      token: "test-token",
      timeoutMs: 1000,
      bucket: "stem-vs-studio",
    }),
    /temporary failure/,
  );

  globalThis.fetch = (async () => Response.json(
    { errorCode: "invalid_payload", errorMessage: "bad payload" },
    { status: 400 },
  )) as typeof fetch;
  await assert.rejects(
    requestAudioProcessor(payload, {
      url: "http://audio-processor:8000",
      token: "test-token",
      timeoutMs: 1000,
      bucket: "stem-vs-studio",
    }),
    UnrecoverableError,
  );
});
