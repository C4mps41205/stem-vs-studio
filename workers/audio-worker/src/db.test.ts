import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool, PoolClient } from "pg";
import { markJobSucceeded } from "./db.js";
import type { ProcessorOutput, SeparationPayload } from "./processor-client.js";

const payload: SeparationPayload = {
  jobId: "00000000-0000-0000-0000-000000000001",
  projectId: "00000000-0000-0000-0000-000000000002",
  userId: "00000000-0000-0000-0000-000000000003",
  sourceObjectKey: "users/user-id/uploads/source.wav",
  model: "2stems",
};

const output: ProcessorOutput = {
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
    payload.sourceObjectKey,
    "users/user-id/projects/project-id/stems/job-id/vocals.wav",
    "users/user-id/projects/project-id/stems/job-id/other.wav",
  ].map((audioObjectKey) => ({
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
  })),
};

function createPool(options: { missingAudio?: boolean } = {}) {
  const calls: Array<{ query: string; values?: unknown[] }> = [];
  let fileObjectId = 0;
  const client = {
    async query(query: string, values?: unknown[]) {
      calls.push({ query, values });
      if (query.includes("SELECT id FROM jobs"))
        return { rows: [{ id: payload.jobId }], rowCount: 1 };
      if (query.includes("SELECT id FROM tracks")) return { rows: [], rowCount: 0 };
      if (query.includes("UPDATE file_objects") && query.includes("SET duration_ms")) {
        return { rows: [], rowCount: options.missingAudio ? 0 : 1 };
      }
      if (query.includes("INSERT INTO file_objects")) {
        fileObjectId += 1;
        return { rows: [{ id: `file-${fileObjectId}` }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  } as unknown as PoolClient;
  const pool = {
    async connect() {
      return client;
    },
  } as unknown as Pool;
  return { pool, calls };
}

test("persists waveform file objects and includes them in the succeeded job output", async () => {
  const { pool, calls } = createPool();
  await markJobSucceeded(pool, payload, output);

  const waveformInserts = calls.filter(
    (call) =>
      call.query.includes("INSERT INTO file_objects") && call.query.includes("'waveform_peaks'")
  );
  assert.equal(waveformInserts.length, 3);
  assert.ok(
    waveformInserts.every((call) => call.query.includes("sample_rate,channels,upload_status"))
  );
  const durationUpdates = calls.filter(
    (call) => call.query.includes("UPDATE file_objects") && call.query.includes("SET duration_ms")
  );
  assert.equal(durationUpdates.length, 3);
  assert.ok(
    durationUpdates.every(
      (call) => call.values?.[2] === "stem-vs-studio" && call.values?.[3] === 180000
    )
  );

  const successUpdate = calls.find((call) => call.query.includes("SET status='succeeded'"));
  assert.ok(successUpdate);
  const outputJson = JSON.parse(String(successUpdate.values?.[1])) as {
    waveforms: Array<{ audioObjectKey: string; fileObjectId: string }>;
  };
  assert.equal(outputJson.waveforms.length, 3);
  assert.equal(outputJson.waveforms[0].audioObjectKey, payload.sourceObjectKey);
  assert.ok(outputJson.waveforms.every((waveform) => waveform.fileObjectId.startsWith("file-")));
  assert.ok(calls.some((call) => call.query === "COMMIT"));
});

test("does not finalize a job if its waveform audio object is missing", async () => {
  const { pool, calls } = createPool({ missingAudio: true });

  await assert.rejects(
    markJobSucceeded(pool, payload, output),
    /Audio object for waveform was not found/
  );
  assert.ok(calls.some((call) => call.query === "ROLLBACK"));
  assert.ok(!calls.some((call) => call.query.includes("SET status='succeeded'")));
});
