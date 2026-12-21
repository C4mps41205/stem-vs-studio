import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { UnrecoverableError } from "bullmq";
import {
  requestAudioProcessor,
  requestChordAnalysis,
  requestTempoAnalysis,
  type ChordAnalysisPayload,
  type SeparationPayload,
  type TempoAnalysisPayload,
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

test("accepts all six stems returned for the six-stem Demucs model", async () => {
  const demucsPayload: SeparationPayload = { ...payload, model: "htdemucs_6s" };
  const stemKinds = ["vocals", "drums", "bass", "guitar", "piano", "other"] as const;
  const stems = stemKinds.map((stemKind) => {
    const objectKey = `users/user-id/projects/project-id/stems/job-id/${stemKind}.wav`;
    return {
      stemKind,
      name: stemKind,
      objectKey,
      bucket: "stem-vs-studio",
      sizeBytes: 120,
      mimeType: "audio/wav",
    };
  });
  const audioObjectKeys = [payload.sourceObjectKey, ...stems.map((stem) => stem.objectKey)];
  const waveforms = audioObjectKeys.map((audioObjectKey) => ({
    audioObjectKey,
    objectKey: `${audioObjectKey}.waveform-v1.json`,
    bucket: "stem-vs-studio",
    sizeBytes: 120,
    mimeType: "application/json",
    version: 1,
    algorithm: "ffmpeg-mono-peak-v1",
    normalization: "global_peak",
    durationMs: 180000,
    peakCount: 2048,
  }));
  const demucsResponse = {
    ...validResponse,
    output: {
      model: "htdemucs_6s",
      sourceObjectKey: payload.sourceObjectKey,
      stems,
      waveforms,
    },
  };
  let request: Request | undefined;
  globalThis.fetch = (async (input, init) => {
    request = new Request(input, init);
    return Response.json(demucsResponse);
  }) as typeof fetch;

  const result = await requestAudioProcessor(demucsPayload, {
    url: "http://audio-processor:8000",
    token: "test-token",
    timeoutMs: 1000,
    bucket: "stem-vs-studio",
  });

  assert.equal(result.model, "htdemucs_6s");
  assert.deepEqual(
    result.stems.map((stem) => stem.stemKind),
    stemKinds
  );
  assert.ok(request);
  assert.equal(JSON.parse(await request.text()).model, "htdemucs_6s");
});

test("accepts four stems returned for a four-stem Demucs model", async () => {
  const demucsPayload: SeparationPayload = { ...payload, model: "mdx_extra" };
  const stemKinds = ["vocals", "drums", "bass", "other"] as const;
  const stems = stemKinds.map((stemKind) => {
    const objectKey = `users/user-id/projects/project-id/stems/job-id/${stemKind}.wav`;
    return {
      stemKind,
      name: stemKind,
      objectKey,
      bucket: "stem-vs-studio",
      sizeBytes: 120,
      mimeType: "audio/wav",
    };
  });
  const audioObjectKeys = [payload.sourceObjectKey, ...stems.map((stem) => stem.objectKey)];
  const waveforms = audioObjectKeys.map((audioObjectKey) => ({
    audioObjectKey,
    objectKey: `${audioObjectKey}.waveform-v1.json`,
    bucket: "stem-vs-studio",
    sizeBytes: 120,
    mimeType: "application/json",
    version: 1,
    algorithm: "ffmpeg-mono-peak-v1",
    normalization: "global_peak",
    durationMs: 180000,
    peakCount: 2048,
  }));
  const demucsResponse = {
    ...validResponse,
    output: {
      model: "mdx_extra",
      sourceObjectKey: payload.sourceObjectKey,
      stems,
      waveforms,
    },
  };
  globalThis.fetch = (async () => Response.json(demucsResponse)) as typeof fetch;

  const result = await requestAudioProcessor(demucsPayload, {
    url: "http://audio-processor:8000",
    token: "test-token",
    timeoutMs: 1000,
    bucket: "stem-vs-studio",
  });

  assert.equal(result.model, "mdx_extra");
  assert.deepEqual(
    result.stems.map((stem) => stem.stemKind),
    stemKinds
  );
});

test("rejects incomplete or out-of-scope processor output without retrying", async () => {
  globalThis.fetch = (async () =>
    Response.json({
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
    UnrecoverableError
  );
});

test("rejects incomplete or oversized waveform metadata without retrying", async () => {
  globalThis.fetch = (async () =>
    Response.json({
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
    UnrecoverableError
  );

  globalThis.fetch = (async () =>
    Response.json({
      ...validResponse,
      output: {
        ...validResponse.output,
        waveforms: validResponse.output.waveforms.map((waveform, index) =>
          index === 0 ? { ...waveform, sizeBytes: 32 * 1024 + 1 } : waveform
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
    UnrecoverableError
  );
});

test("retries transient processor errors and treats request validation as permanent", async () => {
  globalThis.fetch = (async () =>
    Response.json(
      { errorCode: "processor_failed", errorMessage: "temporary failure" },
      { status: 503 }
    )) as typeof fetch;
  await assert.rejects(
    requestAudioProcessor(payload, {
      url: "http://audio-processor:8000",
      token: "test-token",
      timeoutMs: 1000,
      bucket: "stem-vs-studio",
    }),
    /temporary failure/
  );

  globalThis.fetch = (async () =>
    Response.json(
      { errorCode: "invalid_payload", errorMessage: "bad payload" },
      { status: 400 }
    )) as typeof fetch;
  await assert.rejects(
    requestAudioProcessor(payload, {
      url: "http://audio-processor:8000",
      token: "test-token",
      timeoutMs: 1000,
      bucket: "stem-vs-studio",
    }),
    UnrecoverableError
  );
});

const tempoPayload: TempoAnalysisPayload = {
  jobId: "job-id",
  projectId: "project-id",
  userId: "user-id",
  sourceObjectKey: "users/user-id/uploads/source.wav",
};

const validTempoResponse = {
  ok: true,
  jobId: tempoPayload.jobId,
  output: {
    projectId: tempoPayload.projectId,
    sourceObjectKey: tempoPayload.sourceObjectKey,
    bpm: 120.5,
    timeSignatureNum: 4,
    timeSignatureDen: 4,
    beatOffsetMs: 0,
    tempoMap: [
      { positionMs: 0, bpm: 120.5, timeSignatureNum: 4, timeSignatureDen: 4 },
      { positionMs: 30_000, bpm: 122 },
    ],
    beatCount: 64,
    durationMs: 30_000,
    confidence: 0.72,
  },
};

test("requests tempo analysis and accepts valid metadata", async () => {
  let request: Request | undefined;
  globalThis.fetch = (async (input, init) => {
    request = new Request(input, init);
    return Response.json(validTempoResponse);
  }) as typeof fetch;

  const result = await requestTempoAnalysis(tempoPayload, {
    url: "http://audio-processor:8000",
    token: "test-token",
    timeoutMs: 1000,
  });

  assert.equal(request?.url, "http://audio-processor:8000/v1/analyze/tempo");
  assert.equal(request?.headers.get("authorization"), "Bearer test-token");
  assert.equal(result.bpm, 120.5);
  assert.equal(result.tempoMap.length, 2);
  assert.equal(result.confidence, 0.72);
});

test("rejects invalid tempo metadata without retrying", async () => {
  const invalidOutputs = [
    { ...validTempoResponse.output, bpm: 10 },
    { ...validTempoResponse.output, tempoMap: [] },
    { ...validTempoResponse.output, beatCount: 0 },
    { ...validTempoResponse.output, confidence: 2 },
    { ...validTempoResponse.output, tempoMap: [{ positionMs: -1, bpm: 120 }] },
  ];
  for (const output of invalidOutputs) {
    globalThis.fetch = (async () =>
      Response.json({ ...validTempoResponse, output })) as typeof fetch;
    await assert.rejects(
      requestTempoAnalysis(tempoPayload, {
        url: "http://audio-processor:8000",
        token: "test-token",
        timeoutMs: 1000,
      }),
      UnrecoverableError
    );
  }

  globalThis.fetch = (async () =>
    Response.json({ ...validTempoResponse, jobId: "other-job" })) as typeof fetch;
  await assert.rejects(
    requestTempoAnalysis(tempoPayload, {
      url: "http://audio-processor:8000",
      token: "test-token",
      timeoutMs: 1000,
    }),
    UnrecoverableError
  );
});

test("retries transient tempo analysis errors", async () => {
  globalThis.fetch = (async () =>
    Response.json(
      { errorCode: "processor_failed", errorMessage: "temporary failure" },
      { status: 503 }
    )) as typeof fetch;

  await assert.rejects(
    requestTempoAnalysis(tempoPayload, {
      url: "http://audio-processor:8000",
      token: "test-token",
      timeoutMs: 1000,
    }),
    /temporary failure/
  );
});

const chordPayload: ChordAnalysisPayload = {
  jobId: "job-id",
  projectId: "project-id",
  userId: "user-id",
  sourceObjectKey: "users/user-id/projects/project-id/stems/job-id/guitar.wav",
  fileObjectId: "file-guitar",
  stemKind: "guitar",
  trackName: "Guitar",
};

const validChordResponse = {
  ok: true,
  jobId: chordPayload.jobId,
  output: {
    projectId: chordPayload.projectId,
    sourceObjectKey: chordPayload.sourceObjectKey,
    model: "lv-chordia-onnx",
    tuning: 0,
    confidence: 0.75,
    frames: 86,
    durationMs: 2000,
    chords: [
      { startMs: 0, endMs: 1000, label: "C:maj", confidence: 0.8 },
      { startMs: 1000, endMs: 2000, label: "G:maj", confidence: 0.7 },
    ],
  },
};

test("requests chord analysis and accepts valid metadata", async () => {
  let request: Request | undefined;
  globalThis.fetch = (async (input, init) => {
    request = new Request(input, init);
    return Response.json(validChordResponse);
  }) as typeof fetch;

  const result = await requestChordAnalysis(chordPayload, {
    url: "http://audio-processor:8000",
    token: "test-token",
    timeoutMs: 1000,
  });

  assert.equal(request?.url, "http://audio-processor:8000/v1/analyze/chords");
  assert.equal(result.chords.length, 2);
  assert.equal(result.chords[1].label, "G:maj");
  assert.equal(result.confidence, 0.75);
});

test("rejects invalid chord metadata without retrying", async () => {
  const invalidOutputs = [
    { ...validChordResponse.output, model: "other" },
    { ...validChordResponse.output, frames: 0 },
    {
      ...validChordResponse.output,
      chords: [{ startMs: 1000, endMs: 500, label: "C:maj", confidence: 0.8 }],
    },
    {
      ...validChordResponse.output,
      chords: [{ startMs: 0, endMs: 1000, label: "", confidence: 0.8 }],
    },
  ];
  for (const output of invalidOutputs) {
    globalThis.fetch = (async () =>
      Response.json({ ...validChordResponse, output })) as typeof fetch;
    await assert.rejects(
      requestChordAnalysis(chordPayload, {
        url: "http://audio-processor:8000",
        token: "test-token",
        timeoutMs: 1000,
      }),
      UnrecoverableError
    );
  }
});
