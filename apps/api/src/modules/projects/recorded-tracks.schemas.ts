import { z } from "zod";

export const recordingContentTypes = ["audio/wav", "audio/webm"] as const;
export type RecordingContentType = (typeof recordingContentTypes)[number];

export const idParamSchema = z.uuid();

/** Upper bound for offsets/durations stored in INTEGER columns (~24h in ms). */
export const MAX_OFFSET_MS = 86_400_000;

export const createRecordedUploadSchema = z.object({
  contentType: z.enum(recordingContentTypes),
  sizeBytes: z.number().int().positive(),
});

export const completeRecordedTrackSchema = z.object({
  checksumSha256: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
  name: z.string().trim().min(1).max(120).optional(),
  startOffsetMs: z.number().int().min(0).max(MAX_OFFSET_MS).optional(),
});

export const updateTrackSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    startOffsetMs: z.number().int().min(0).max(MAX_OFFSET_MS).optional(),
    volumeDb: z.number().min(-60).max(12).optional(),
    pan: z.number().min(-1).max(1).optional(),
    isMuted: z.boolean().optional(),
    isSolo: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field must be provided",
  });

export type CreateRecordedUploadInput = z.infer<typeof createRecordedUploadSchema>;
export type CompleteRecordedTrackInput = z.infer<typeof completeRecordedTrackSchema>;
export type UpdateTrackInput = z.infer<typeof updateTrackSchema>;
