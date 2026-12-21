/**
 * Single source of truth for separation model metadata in the audio worker.
 * Keep in sync with apps/api/src/lib/separation-models.ts and
 * workers/audio-processor/src/separation_models.py when adding a model.
 */
export type StemKind = "vocals" | "drums" | "bass" | "guitar" | "piano" | "other";
export type SeparationEngine = "spleeter" | "demucs" | "audio-separator";

export type SeparationModelInfo = {
  engine: SeparationEngine;
  stems: readonly StemKind[];
};

export const SEPARATION_MODELS = {
  "2stems": { engine: "spleeter", stems: ["vocals", "other"] },
  "4stems": { engine: "spleeter", stems: ["vocals", "drums", "bass", "other"] },
  "5stems": { engine: "spleeter", stems: ["vocals", "drums", "bass", "piano", "other"] },
  htdemucs: { engine: "demucs", stems: ["vocals", "drums", "bass", "other"] },
  htdemucs_ft: { engine: "demucs", stems: ["vocals", "drums", "bass", "other"] },
  htdemucs_6s: {
    engine: "demucs",
    stems: ["vocals", "drums", "bass", "guitar", "piano", "other"],
  },
  hdemucs_mmi: { engine: "demucs", stems: ["vocals", "drums", "bass", "other"] },
  mdx: { engine: "demucs", stems: ["vocals", "drums", "bass", "other"] },
  mdx_extra: { engine: "demucs", stems: ["vocals", "drums", "bass", "other"] },
  mdx_q: { engine: "demucs", stems: ["vocals", "drums", "bass", "other"] },
  mdx_extra_q: { engine: "demucs", stems: ["vocals", "drums", "bass", "other"] },
  as_mdxnet_voc_ft: { engine: "audio-separator", stems: ["vocals", "other"] },
  as_mdxnet_inst_hq_3: { engine: "audio-separator", stems: ["vocals", "other"] },
  as_kim_vocal_1: { engine: "audio-separator", stems: ["vocals", "other"] },
  as_vr_vocal_4: { engine: "audio-separator", stems: ["vocals", "other"] },
} as const satisfies Record<string, SeparationModelInfo>;

export type SeparationModel = keyof typeof SEPARATION_MODELS;

export const SEPARATION_MODEL_IDS = Object.keys(SEPARATION_MODELS) as SeparationModel[];

const STEM_KINDS: readonly StemKind[] = ["vocals", "drums", "bass", "guitar", "piano", "other"];

export function isSeparationModel(value: unknown): value is SeparationModel {
  return (
    typeof value === "string" && Object.prototype.hasOwnProperty.call(SEPARATION_MODELS, value)
  );
}

export function isStemKind(value: unknown): value is StemKind {
  return typeof value === "string" && (STEM_KINDS as readonly string[]).includes(value);
}

export function expectedStems(model: SeparationModel): readonly StemKind[] {
  return SEPARATION_MODELS[model].stems;
}
