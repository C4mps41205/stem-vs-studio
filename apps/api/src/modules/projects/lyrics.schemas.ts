import { z } from "zod";

export const MAX_LYRICS_CONTENT_LENGTH = 50000;
export const MAX_LYRICS_LANGUAGE_LENGTH = 35;

export const projectIdParamSchema = z.string().uuid();

export const lyricsSegmentSchema = z
  .object({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative().optional(),
    text: z.string()
  })
  .refine((segment) => segment.endMs === undefined || segment.endMs >= segment.startMs, {
    message: "endMs must be greater than or equal to startMs",
    path: ["endMs"]
  });

export const upsertLyricsSchema = z.object({
  content: z.string().max(MAX_LYRICS_CONTENT_LENGTH),
  language: z.string().trim().min(1).max(MAX_LYRICS_LANGUAGE_LENGTH).optional(),
  segments: z.array(lyricsSegmentSchema).optional()
});

export type LyricsSegment = z.infer<typeof lyricsSegmentSchema>;
export type UpsertLyricsInput = z.infer<typeof upsertLyricsSchema>;
