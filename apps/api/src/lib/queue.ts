import { Queue } from "bullmq";
import { loadEnv } from "../config.js";

const env = loadEnv();

export type SeparateJobPayload = {
  jobId: string;
  projectId: string;
  userId: string;
  sourceObjectKey: string;
  model: "2stems" | "4stems" | "5stems";
};

export const audioQueue = new Queue<SeparateJobPayload>(env.AUDIO_QUEUE_NAME, {
  connection: { url: env.REDIS_URL },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 200,
    removeOnFail: 200,
  },
});

export async function enqueueSeparation(payload: SeparateJobPayload): Promise<string> {
  const existing = await audioQueue.getJob(payload.jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === "completed" || state === "failed") {
      await existing.remove();
    } else {
      return existing.id ?? payload.jobId;
    }
  }

  const job = await audioQueue.add("separate", payload, { jobId: payload.jobId });
  if (!job.id) throw new Error("BullMQ did not return a job id");
  return job.id;
}
