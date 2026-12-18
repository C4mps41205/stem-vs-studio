import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { UnrecoverableError } from "bullmq";
import {
  requestAudioProcessor,
  requestTranscription,
  type SeparationPayload,
  type TranscriptionPayload,
} from "./processor-client.js";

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
    waveforms: [
      {
        audioObjectKey: payload.sourceObjectKey,
        objectKey: `${payload.sourceObjectKey}.waveform-v1.json`,
        bucket: "stem-vs-studio",
        sizeBytes: 120,
        mimeType: "application/json",
        version: 1,
        algorithm: "ffmpeg-mono-peak-v1",
        normalization: "global_peak",
        durationMs: 180000,
        peakCount: 2048,
      },
      {
        audioObjectKey: "users/user-id/projects/project-id/stems/job-id/vocals.wav",
        objectKey: "users/user-id/projects/project-id/stems/job-id/vocals.wav.waveform-v1.json",
        bucket: "stem-vs-studio",
        sizeBytes: 120,
        mimeType: "application/json",
        version: 1,
        algorithm: "ffmpeg-mono-peak-v1",
        normalization: "global_peak",
        durationMs: 180000,
        peakCount: 2048,
      },
      {
        audioObjectKey: "users/user-id/projects/project-id/stems/job-id/other.wav",
        objectKey: "users/user-id/projects/project-id/stems/job-id/other.wav.waveform-v1.json",
        bucket: "stem-vs-studio",
        sizeBytes: 120,
        mimeType: "application/json",
        version: 1,
        algorithm: "ffmpeg-mono-peak-v1",
        normalization: "global_peak",
        durationMs: 180000,
        peakCount: 2048,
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
  assert.equal(result.waveforms.length, 3);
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

test("rejects incomplete or oversized waveform metadata without retrying", async () => {
  globalThis.fetch = (async () => Response.json({
    ...validResponse,
    output: {
      ...validResponse.output,
      waveforms: validResponse.output.waveforms.slice(0, 2),
    },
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

  globalThis.fetch = (async () => Response.json({
    ...validResponse,
    output: {
      ...validResponse.output,
      waveforms: validResponse.output.waveforms.map((waveform, index) =>
        index === 0 ? { ...waveform, sizeBytes: 32 * 1024 + 1 } : waveform,
      ),
    },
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

const transcriptionPayload: TranscriptionPayload = {
  jobId: "00000000-0000-0000-0000-000000000001",
  projectId: "00000000-0000-0000-0000-000000000002",
  userId: "00000000-0000-0000-0000-000000000003",
  sourceObjectKey: "users/user-id/uploads/source.wav",
  vocalsObjectKey: "users/user-id/projects/project-id/stems/job-id/vocals.wav",
};

const validTranscriptionResponse = {
  ok: true,
  jobId: transcriptionPayload.jobId,
  output: {
    language: "en",
    segments: [
      { startMs: 0, endMs: 1250, text: "Hello" },
      { startMs: 1250, endMs: 2500, text: "world" },
    ],
    text: "Hello\nworld",
  },
};

test("sends a transcription request and accepts valid lyrics output", async () => {
  let request: Request | undefined;
  globalThis.fetch = (async (input, init) => {
    request = new Request(input, init);
    return Response.json(validTranscriptionResponse);
  }) as typeof fetch;

  const result = await requestTranscription(transcriptionPayload, {
    url: "http://audio-processor:8000",
    token: "test-token",
    timeoutMs: 1000,
  });

  assert.equal(request?.url, "http://audio-processor:8000/v1/jobs/transcribe");
  assert.equal(request?.headers.get("authorization"), "Bearer test-token");
  const body = (await request?.json()) as Record<string, unknown>;
  assert.equal(body.vocalsObjectKey, transcriptionPayload.vocalsObjectKey);
  assert.deepEqual(result, {
    language: "en",
    segments: [
      { startMs: 0, endMs: 1250, text: "Hello" },
      { startMs: 1250, endMs: 2500, text: "world" },
    ],
    text: "Hello\nworld",
  });
});

test("rejects malformed transcription output without retrying", async () => {
  const invalidOutputs = [
    { ...validTranscriptionResponse, jobId: "another-job" },
    {
      ...validTranscriptionResponse,
      output: { ...validTranscriptionResponse.output, segments: [{ startMs: 10, endMs: 5, text: "x" }] },
    },
    {
      ...validTranscriptionResponse,
      output: { ...validTranscriptionResponse.output, segments: [{ startMs: -1, endMs: 5, text: "x" }] },
    },
    {
      ...validTranscriptionResponse,
      output: { ...validTranscriptionResponse.output, language: "x".repeat(36) },
    },
    {
      ...validTranscriptionResponse,
      output: { ...validTranscriptionResponse.output, text: "" },
    },
  ];

  for (const response of invalidOutputs) {
    globalThis.fetch = (async () => Response.json(response)) as typeof fetch;
    await assert.rejects(
      requestTranscription(transcriptionPayload, {
        url: "http://audio-processor:8000",
        token: "test-token",
        timeoutMs: 1000,
      }),
      UnrecoverableError,
    );
  }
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
