/**
 * Single source of truth for separation model identifiers accepted by the API.
 * Keep in sync with workers/audio-processor/src/separation_models.py and
 * workers/audio-worker/src/separation-models.ts when adding a model.
 */
export const SEPARATION_MODEL_IDS = [
  "2stems",
  "4stems",
  "5stems",
  "htdemucs",
  "htdemucs_ft",
  "htdemucs_6s",
  "hdemucs_mmi",
  "mdx",
  "mdx_extra",
  "mdx_q",
  "mdx_extra_q",
  "as_mdxnet_voc_ft",
  "as_mdxnet_inst_hq_3",
  "as_kim_vocal_1",
  "as_vr_vocal_4",
] as const;

export type SeparationModel = (typeof SEPARATION_MODEL_IDS)[number];

export function isSeparationModel(value: unknown): value is SeparationModel {
  return typeof value === "string" && (SEPARATION_MODEL_IDS as readonly string[]).includes(value);
}
