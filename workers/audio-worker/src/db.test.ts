import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool, PoolClient } from "pg";
import {
  markChordJobRunning,
  markChordJobSucceeded,
  markJobSucceeded,
  markLyricsJobRunning,
  markLyricsJobSucceeded,
  markTempoJobRunning,
  markTempoJobSucceeded,
} from "./db.js";
import type {
  ChordAnalysisOutput,
  ChordAnalysisPayload,
  LyricsAnalysisOutput,
  LyricsAnalysisPayload,
  ProcessorOutput,
  SeparationPayload,
  TempoAnalysisOutput,
  TempoAnalysisPayload,
} from "./processor-client.js";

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

const tempoPayload: TempoAnalysisPayload = {
  jobId: "00000000-0000-0000-0000-000000000001",
  projectId: "00000000-0000-0000-0000-000000000002",
  userId: "00000000-0000-0000-0000-000000000003",
  sourceObjectKey: "users/user-id/uploads/source.wav",
};

const tempoOutput: TempoAnalysisOutput = {
  bpm: 120.5,
  timeSignatureNum: 4,
  timeSignatureDen: 4,
  beatOffsetMs: 0,
  tempoMap: [
    { positionMs: 0, bpm: 120.5 },
    { positionMs: 30_000, bpm: 122 },
  ],
  beatCount: 64,
  durationMs: 30_000,
  confidence: 0.7,
};

function createTempoPool(options: { jobRunning?: boolean } = {}) {
  const calls: Array<{ query: string; values?: unknown[] }> = [];
  const client = {
    async query(query: string, values?: unknown[]) {
      calls.push({ query, values });
      if (query.includes("JOIN projects") && query.includes("FOR UPDATE OF j,p")) {
        return {
          rows: [
            {
              status: "queued",
              project_id: tempoPayload.projectId,
              user_id: tempoPayload.userId,
              type: "analyze_tempo",
              source_object_key: tempoPayload.sourceObjectKey,
              upload_status: "uploaded",
            },
          ],
          rowCount: 1,
        };
      }
      if (query.includes("SELECT id FROM jobs")) {
        return {
          rows: options.jobRunning === false ? [] : [{ id: tempoPayload.jobId }],
          rowCount: 1,
        };
      }
      if (query.includes("SELECT id FROM projects") && query.includes("FOR UPDATE")) {
        return { rows: [{ id: tempoPayload.projectId }], rowCount: 1 };
      }
      if (query.includes("COALESCE(MAX(version_number)")) {
        return { rows: [{ version_number: 3 }], rowCount: 1 };
      }
      if (query.includes("INSERT INTO timeline_versions")) {
        return { rows: [{ id: "version-3" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  } as unknown as PoolClient;
  return { pool: { connect: async () => client } as unknown as Pool, calls };
}

test("marks a queued tempo job running without touching project status", async () => {
  const { pool, calls } = createTempoPool();

  assert.equal(await markTempoJobRunning(pool, tempoPayload), true);
  assert.ok(calls.some((call) => call.query.includes("SET status='running'")));
  assert.ok(!calls.some((call) => call.query.includes("UPDATE projects")));
  assert.ok(calls.some((call) => call.query === "COMMIT"));
});

test("persists an immutable auto timeline version for a succeeded tempo job", async () => {
  const { pool, calls } = createTempoPool();

  await markTempoJobSucceeded(pool, tempoPayload, tempoOutput);

  const insert = calls.find((call) => call.query.includes("INSERT INTO timeline_versions"));
  assert.ok(insert);
  assert.ok(insert.query.includes("'auto'"));
  assert.equal(insert.values?.[1], 3);
  assert.equal(insert.values?.[0], tempoPayload.projectId);
  const projectLock = calls.find(
    (call) => call.query.includes("SELECT id FROM projects") && call.query.includes("FOR UPDATE")
  );
  assert.ok(projectLock, "the project row must be locked before computing the version number");
  const jobUpdate = calls.find((call) => call.query.includes("SET status='succeeded'"));
  assert.equal(jobUpdate?.values?.[2], "version-3");
  const pointerUpdate = calls.find((call) => call.query.includes("current_timeline_version_id"));
  assert.equal(pointerUpdate?.values?.[0], "version-3");
  assert.ok(calls.some((call) => call.query === "COMMIT"));
});

test("rolls back when the tempo job is no longer running", async () => {
  const { pool, calls } = createTempoPool({ jobRunning: false });

  await assert.rejects(markTempoJobSucceeded(pool, tempoPayload, tempoOutput));
  assert.ok(calls.some((call) => call.query === "ROLLBACK"));
  assert.ok(!calls.some((call) => call.query.includes("INSERT INTO timeline_versions")));
});

const chordPayload: ChordAnalysisPayload = {
  jobId: "00000000-0000-0000-0000-000000000011",
  projectId: "00000000-0000-0000-0000-000000000012",
  userId: "00000000-0000-0000-0000-000000000013",
  sourceObjectKey: "users/user-id/projects/project-id/stems/job-id/guitar.wav",
  fileObjectId: "00000000-0000-0000-0000-000000000014",
  stemKind: "guitar",
  trackName: "Guitar",
};

const chordOutput: ChordAnalysisOutput = {
  model: "lv-chordia-onnx",
  tuning: 0,
  chords: [
    { startMs: 0, endMs: 1000, label: "C:maj", confidence: 0.8 },
    { startMs: 1000, endMs: 2000, label: "G:maj", confidence: 0.7 },
  ],
  confidence: 0.75,
  frames: 86,
  durationMs: 2000,
};

function createChordPool(options: { jobRunning?: boolean } = {}) {
  const calls: Array<{ query: string; values?: unknown[] }> = [];
  const client = {
    async query(query: string, values?: unknown[]) {
      calls.push({ query, values });
      if (query.includes("JOIN projects") && query.includes("FOR UPDATE OF j,p")) {
        return {
          rows: [
            {
              status: "queued",
              project_id: chordPayload.projectId,
              user_id: chordPayload.userId,
              type: "analyze_chords",
              source_object_key: chordPayload.sourceObjectKey,
              upload_status: "uploaded",
              file_object_id: chordPayload.fileObjectId,
              stem_kind: chordPayload.stemKind,
              track_name: chordPayload.trackName,
            },
          ],
          rowCount: 1,
        };
      }
      if (query.includes("FROM jobs j")) {
        return {
          rows: options.jobRunning === false ? [] : [{ id: chordPayload.jobId }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  } as unknown as PoolClient;
  return { pool: { connect: async () => client } as unknown as Pool, calls };
}

test("marks a chord job running without touching project status", async () => {
  const { pool, calls } = createChordPool();

  assert.equal(await markChordJobRunning(pool, chordPayload), true);
  assert.ok(calls.some((call) => call.query.includes("SET status='running'")));
  assert.ok(!calls.some((call) => call.query.includes("UPDATE projects")));
});

test("persists chord analysis and finalizes the job", async () => {
  const { pool, calls } = createChordPool();

  await markChordJobSucceeded(pool, chordPayload, chordOutput);

  const insert = calls.find((call) => call.query.includes("INSERT INTO chord_analyses"));
  assert.ok(insert);
  assert.equal(insert.values?.[2], chordPayload.fileObjectId);
  assert.equal(insert.values?.[4], chordPayload.trackName);
  const update = calls.find((call) => call.query.includes("SET status='succeeded'"));
  assert.ok(update);
  assert.ok(calls.some((call) => call.query === "COMMIT"));
});

test("rolls back when the chord job is no longer running", async () => {
  const { pool, calls } = createChordPool({ jobRunning: false });

  await assert.rejects(markChordJobSucceeded(pool, chordPayload, chordOutput));
  assert.ok(calls.some((call) => call.query === "ROLLBACK"));
  assert.ok(!calls.some((call) => call.query.includes("INSERT INTO chord_analyses")));
});

const lyricsPayload: LyricsAnalysisPayload = {
  jobId: "00000000-0000-0000-0000-000000000021",
  projectId: "00000000-0000-0000-0000-000000000022",
  userId: "00000000-0000-0000-0000-000000000023",
  sourceObjectKey: "users/user-id/uploads/source.wav",
  vocalsObjectKey: "users/user-id/stems/vocals.wav",
  vocalsFileId: "00000000-0000-0000-0000-000000000025",
  separationModel: "htdemucs_6s",
  sourceFileId: "00000000-0000-0000-0000-000000000024",
};

const lyricsOutput: LyricsAnalysisOutput = {
  model: "faster-whisper-small",
  language: "en",
  segments: [
    {
      startMs: 0,
      endMs: 1000,
      text: "hello",
      confidence: 0.8,
      words: [{ startMs: 0, endMs: 500, text: "hello", probability: 0.9 }],
    },
  ],
  text: "hello",
  durationMs: 1000,
};

function createLyricsPool(options: { jobRunning?: boolean } = {}) {
  const calls: Array<{ query: string; values?: unknown[] }> = [];
  const client = {
    async query(query: string, values?: unknown[]) {
      calls.push({ query, values });
      if (query.includes("JOIN projects") && query.includes("FOR UPDATE OF j,p")) {
        return {
          rows: [
            {
              status: "queued",
              project_id: lyricsPayload.projectId,
              user_id: lyricsPayload.userId,
              type: "transcribe_lyrics",
              source_object_key: lyricsPayload.sourceObjectKey,
              upload_status: "uploaded",
              source_file_id: lyricsPayload.sourceFileId,
              vocals_object_key: lyricsPayload.vocalsObjectKey,
              vocals_file_id: lyricsPayload.vocalsFileId,
              separation_model: lyricsPayload.separationModel,
            },
          ],
          rowCount: 1,
        };
      }
      if (query.includes("FROM jobs j")) {
        return {
          rows: options.jobRunning === false ? [] : [{ id: lyricsPayload.jobId }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  } as unknown as PoolClient;
  return { pool: { connect: async () => client } as unknown as Pool, calls };
}

test("marks a lyrics job running without touching project status", async () => {
  const { pool, calls } = createLyricsPool();

  assert.equal(await markLyricsJobRunning(pool, lyricsPayload), true);
  assert.ok(calls.some((call) => call.query.includes("SET status='running'")));
  assert.ok(!calls.some((call) => call.query.includes("UPDATE projects")));
});

test("persists lyrics and finalizes the job", async () => {
  const { pool, calls } = createLyricsPool();

  await markLyricsJobSucceeded(pool, lyricsPayload, lyricsOutput);

  const insert = calls.find((call) => call.query.includes("INSERT INTO project_lyrics"));
  assert.ok(insert);
  assert.equal(insert.values?.[0], lyricsPayload.projectId);
  assert.equal(insert.values?.[1], "hello");
  assert.equal(insert.values?.[4], lyricsPayload.sourceFileId);
  assert.equal(insert.values?.[5], lyricsPayload.vocalsFileId);
  assert.equal(insert.values?.[6], lyricsPayload.separationModel);
  assert.ok(calls.some((call) => call.query === "COMMIT"));
});

test("rolls back when the lyrics job is no longer running", async () => {
  const { pool, calls } = createLyricsPool({ jobRunning: false });

  await assert.rejects(markLyricsJobSucceeded(pool, lyricsPayload, lyricsOutput));
  assert.ok(calls.some((call) => call.query === "ROLLBACK"));
  assert.ok(!calls.some((call) => call.query.includes("INSERT INTO project_lyrics")));
});
