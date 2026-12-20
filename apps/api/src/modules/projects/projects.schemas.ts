import { z } from "zod";

export const allowedAudioExtensions = [".wav", ".mp3", ".flac", ".m4a", ".aac", ".ogg"] as const;

export const createUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().positive(),
});

export const completeUploadSchema = z.object({
  checksumSha256: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  fileId: z.uuid(),
});

export const separationModelSchema = z.enum(["2stems", "4stems", "5stems"]);

export const playbackPreferencesSchema = z.object({
  originalKey: z.string().trim().max(8).nullable().optional(),
  pitchOffset: z.number().int().min(-12).max(12).optional(),
});
