import { z } from "zod";
import { SEPARATION_MODEL_IDS } from "../../lib/separation-models.js";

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

export const separationModelSchema = z.enum(SEPARATION_MODEL_IDS);

export const chordAnalysisInputSchema = z.object({
  fileObjectId: z.string().uuid(),
});
export type SeparationModel = z.infer<typeof separationModelSchema>;

export const playbackPreferencesSchema = z.object({
  originalKey: z.string().trim().max(8).nullable().optional(),
  pitchOffset: z.number().int().min(-12).max(12).optional(),
});

export const MAX_TIMELINE_MARKERS = 500;
export const MAX_GUIDE_CUES = 500;
export const MAX_TEMPO_MAP_ENTRIES = 1000;
const INT32_MAX = 2_147_483_647;

export const clickSettingsSchema = z.object({
  timbre: z.enum(["click", "beep", "wood"]).default("click"),
  subdivision: z.enum(["1", "2", "4"]).default("1"),
  accent: z.boolean().default(true),
  countInBars: z.number().int().min(0).max(4).default(1),
});

export const tempoMapEntrySchema = z.object({
  positionMs: z.number().int().nonnegative().max(INT32_MAX),
  bpm: z.number().min(40).max(240),
  timeSignatureNum: z.number().int().min(1).max(16).optional(),
  timeSignatureDen: z.number().int().min(1).max(16).optional(),
});

export const timelineMarkerInputSchema = z.object({
  label: z.string().trim().min(1).max(120),
  positionMs: z.number().int().nonnegative().max(INT32_MAX),
  bar: z.number().int().positive().max(INT32_MAX).nullable().optional(),
  beat: z.number().int().min(0).max(INT32_MAX).nullable().optional(),
  color: z.string().trim().max(32).nullable().optional(),
  sortOrder: z.number().int().min(0).max(INT32_MAX).optional(),
});

export const guideCueInputSchema = z.object({
  trackId: z.uuid(),
  cueAssetId: z.uuid(),
  startMs: z.number().int().nonnegative().max(INT32_MAX),
  gainDb: z.number().min(-60).max(12).optional(),
});

export const timelineVersionInputSchema = z
  .object({
    source: z.enum(["manual", "auto", "hybrid"]).default("manual"),
    bpmMode: z.enum(["fixed", "auto_map"]).default("fixed"),
    bpm: z.number().min(40).max(240).nullable().optional(),
    beatOffsetMs: z.number().int().min(-60000).max(60000).default(0),
    timeSignatureNum: z.number().int().min(1).max(16).default(4),
    timeSignatureDen: z.number().int().min(1).max(16).default(4),
    tempoMap: z.array(tempoMapEntrySchema).max(MAX_TEMPO_MAP_ENTRIES).default([]),
    clickSettings: clickSettingsSchema.default(() => ({
      timbre: "click" as const,
      subdivision: "1" as const,
      accent: true,
      countInBars: 1,
    })),
    markers: z.array(timelineMarkerInputSchema).max(MAX_TIMELINE_MARKERS).default([]),
    guideCues: z.array(guideCueInputSchema).max(MAX_GUIDE_CUES).default([]),
  })
  .superRefine((value, ctx) => {
    if (value.bpmMode === "fixed" && (value.bpm === null || value.bpm === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["bpm"],
        message: "bpm is required when bpmMode is fixed",
      });
    }
    if (value.bpmMode === "auto_map" && value.tempoMap.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["tempoMap"],
        message: "tempoMap must not be empty when bpmMode is auto_map",
      });
    }
  });

export const setCurrentTimelineVersionSchema = z.object({
  timelineVersionId: z.uuid(),
});

export const timelineVersionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type TimelineVersionInput = z.infer<typeof timelineVersionInputSchema>;
export type TimelineMarkerInput = z.infer<typeof timelineMarkerInputSchema>;
export type GuideCueInput = z.infer<typeof guideCueInputSchema>;
export type ClickSettings = z.infer<typeof clickSettingsSchema>;
