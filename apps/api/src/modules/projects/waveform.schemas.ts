import { z } from "zod";

export const MAX_WAVEFORM_BYTES = 32 * 1024;
export const MAX_WAVEFORM_PEAKS = 2048;
export const WAVEFORM_MIME_TYPE = "application/json";

export const waveformPeaksSchema = z
  .object({
    version: z.literal(1),
    algorithm: z.literal("ffmpeg-mono-peak-v1"),
    normalization: z.literal("global_peak"),
    durationMs: z.number().int().positive().max(86_400_000),
    peaks: z.array(z.number().min(0).max(1)).min(1).max(MAX_WAVEFORM_PEAKS),
  })
  // `global_peak` normalization means the maximum peak is exactly 0 (silence)
  // or 1 (normalized); the read path rejects anything else.
  .refine(
    (value) => {
      const maximum = Math.max(...value.peaks);
      return maximum === 0 || maximum === 1;
    },
    { message: "peaks must be normalized so the maximum peak is 0 or 1", path: ["peaks"] }
  );

export type WaveformPeaksInput = z.infer<typeof waveformPeaksSchema>;
