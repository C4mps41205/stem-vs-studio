import { Queue } from "bullmq";
import { loadEnv } from "../config.js";
import type { SeparationModel } from "./separation-models.js";

const env = loadEnv();

export type SeparateJobPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  model: SeparationModel;
};

export type TempoJobPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
};

export type RenderExportPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  timelineVersionId: string;
};

export type ChordJobPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  fileObjectId: string;
  stemKind: string | null;
  trackName: string;
};

export type LyricsJobPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  vocalsObjectKey: string;
  vocalsFileId: string;
  separationModel: string | null;
  sourceFileId: string;
};

export type AudioJobPayload =
  SeparateJobPayload | TempoJobPayload | RenderExportPayload | ChordJobPayload | LyricsJobPayload;
export type AudioJobName =
  "separate" | "analyze_tempo" | "render_export" | "analyze_chords" | "transcribe_lyrics";

export const audioQueue = new Queue<AudioJobPayload>(env.AUDIO_QUEUE_NAME, {
  connection: { url: env.REDIS_URL },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 200,
    removeOnFail: 200,
  },
});

export async function enqueueAudioJob(
  name: AudioJobName,
  payload: AudioJobPayload
): Promise<string> {
  const existing = await audioQueue.getJob(payload.jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === "completed" || state === "failed") {
      await existing.remove();
    } else {
      return existing.id ?? payload.jobId;
    }
  }

  const job = await audioQueue.add(name, payload, { jobId: payload.jobId });
  if (!job.id) throw new Error("BullMQ did not return a job id");
  return job.id;
}

export async function enqueueSeparation(payload: SeparateJobPayload): Promise<string> {
  return enqueueAudioJob("separate", payload);
}

export async function enqueueTempoAnalysis(payload: TempoJobPayload): Promise<string> {
  return enqueueAudioJob("analyze_tempo", payload);
}

export async function enqueueRenderExport(payload: RenderExportPayload): Promise<string> {
  return enqueueAudioJob("render_export", payload);
}

export async function enqueueChordAnalysis(payload: ChordJobPayload): Promise<string> {
  return enqueueAudioJob("analyze_chords", payload);
}

export async function enqueueLyricsTranscription(payload: LyricsJobPayload): Promise<string> {
  return enqueueAudioJob("transcribe_lyrics", payload);
}
