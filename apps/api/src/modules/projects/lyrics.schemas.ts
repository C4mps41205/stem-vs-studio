import { z } from "zod";

export const MAX_LYRICS_CONTENT_LENGTH = 50000;
export const MAX_LYRICS_LANGUAGE_LENGTH = 35;

export const projectIdParamSchema = z.uuid();

export const lyricsWordSchema = z
  .object({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative().optional(),
    text: z.string(),
    probability: z.number().min(0).max(1).optional(),
  })
  .refine((word) => word.endMs === undefined || word.endMs >= word.startMs, {
    message: "endMs must be greater than or equal to startMs",
    path: ["endMs"],
  });

export const lyricsSegmentSchema = z
  .object({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative().optional(),
    text: z.string(),
    confidence: z.number().min(0).max(1).optional(),
    words: z.array(lyricsWordSchema).max(5000).optional(),
  })
  .refine((segment) => segment.endMs === undefined || segment.endMs >= segment.startMs, {
    message: "endMs must be greater than or equal to startMs",
    path: ["endMs"],
  });

export const upsertLyricsSchema = z.object({
  content: z.string().max(MAX_LYRICS_CONTENT_LENGTH),
  language: z.string().trim().min(1).max(MAX_LYRICS_LANGUAGE_LENGTH).optional(),
  segments: z.array(lyricsSegmentSchema).optional(),
});

export type LyricsSegment = z.infer<typeof lyricsSegmentSchema>;
export type UpsertLyricsInput = z.infer<typeof upsertLyricsSchema>;
