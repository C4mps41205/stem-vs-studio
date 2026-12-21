/**
 * Single source of truth for separation model options shown in the UI.
 * Keep the model ids and stems in sync with apps/api/src/lib/separation-models.ts
 * and workers/audio-processor/src/separation_models.py when adding a model.
 */
export type StemKind = "vocals" | "drums" | "bass" | "guitar" | "piano" | "other";
export type SeparationEngine = "spleeter" | "demucs" | "audio-separator";

export const STEM_LABELS: Record<StemKind, string> = {
  vocals: "Vocals",
  drums: "Drums",
  bass: "Bass",
  guitar: "Guitar",
  piano: "Piano",
  other: "Other",
};

export const SEPARATION_ENGINES = [
  { id: "spleeter", label: "Spleeter", vendor: "Deezer" },
  { id: "demucs", label: "Demucs", vendor: "Meta (Facebook)" },
  { id: "audio-separator", label: "Audio Separator", vendor: "UVR / Nomad Karaoke" },
] as const;

export type SeparationEngineInfo = (typeof SEPARATION_ENGINES)[number];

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

export type SeparationModelDefinition = {
  engine: SeparationEngine;
  label: string;
  shortLabel: string;
  icon: string;
  badge?: string;
  description: string;
  stems: readonly StemKind[];
  estimatedTime: string;
  note?: string;
  experimental?: boolean;
};

export type SeparationModelOption = SeparationModelDefinition & {
  value: SeparationModel;
};

const SPLEETER_ESTIMATE = "Estimated: ~45s";
const DEMUCS_ESTIMATE = "CPU processing time varies with track length";
const DEMUCS_NOTE = "Runs on CPU; model weights download on first use.";
const AUDIO_SEPARATOR_ESTIMATE = "CPU processing time varies with track length";
const AUDIO_SEPARATOR_NOTE = "Runs on CPU; model weights (64-121 MB) download on first use.";

const MODEL_DEFINITIONS = [
  {
    value: "2stems",
    engine: "spleeter",
    label: "Spleeter · 2 stems",
    shortLabel: "2 stems",
    icon: "fa-solid fa-microphone-lines",
    description: "Vocals and accompaniment",
    stems: ["vocals", "other"],
    estimatedTime: SPLEETER_ESTIMATE,
  },
  {
    value: "4stems",
    engine: "spleeter",
    label: "Spleeter · 4 stems",
    shortLabel: "4 stems",
    icon: "fa-solid fa-layer-group",
    description: "Vocals, drums, bass, and other",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: SPLEETER_ESTIMATE,
  },
  {
    value: "5stems",
    engine: "spleeter",
    label: "Spleeter · 5 stems",
    shortLabel: "5 stems",
    icon: "fa-solid fa-music",
    description: "Vocals, drums, bass, piano, and other",
    stems: ["vocals", "drums", "bass", "piano", "other"],
    estimatedTime: SPLEETER_ESTIMATE,
    note: "Includes piano separation",
  },
  {
    value: "htdemucs",
    engine: "demucs",
    label: "Demucs · 4 stems",
    shortLabel: "4 stems",
    icon: "fa-solid fa-wave-square",
    badge: "Default",
    description: "Default Hybrid Transformer model: vocals, drums, bass, and other",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: DEMUCS_NOTE,
    experimental: true,
  },
  {
    value: "htdemucs_ft",
    engine: "demucs",
    label: "Demucs · 4 stems (fine-tuned)",
    shortLabel: "4 stems FT",
    icon: "fa-solid fa-bolt",
    badge: "Fine-tuned",
    description: "Fine-tuned htdemucs: potentially better separation, up to 4x slower",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: DEMUCS_NOTE,
    experimental: true,
  },
  {
    value: "htdemucs_6s",
    engine: "demucs",
    label: "Demucs · 6 stems",
    shortLabel: "6 stems",
    icon: "fa-solid fa-guitar",
    badge: "6 stems",
    description:
      "Hybrid Transformer with guitar and piano: vocals, drums, bass, guitar, piano, and other",
    stems: ["vocals", "drums", "bass", "guitar", "piano", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: "Guitar and piano separation is approximate; runs on CPU and downloads weights on first use.",
    experimental: true,
  },
  {
    value: "hdemucs_mmi",
    engine: "demucs",
    label: "Demucs · 4 stems (v3 MMI)",
    shortLabel: "4 stems v3",
    icon: "fa-solid fa-drum",
    description: "Hybrid Demucs v3 retrained on MusDB + 800 songs",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: DEMUCS_NOTE,
    experimental: true,
  },
  {
    value: "mdx",
    engine: "demucs",
    label: "Demucs · 4 stems (MDX)",
    shortLabel: "MDX",
    icon: "fa-solid fa-sliders",
    description: "MDX model trained on MusDB HQ",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: DEMUCS_NOTE,
    experimental: true,
  },
  {
    value: "mdx_extra",
    engine: "demucs",
    label: "Demucs · 4 stems (MDX extra)",
    shortLabel: "MDX Extra",
    icon: "fa-solid fa-headphones",
    badge: "Extra",
    description: "MDX model trained with extra data",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: DEMUCS_NOTE,
    experimental: true,
  },
  {
    value: "mdx_q",
    engine: "demucs",
    label: "Demucs · 4 stems (MDX quantized)",
    shortLabel: "MDX Q",
    icon: "fa-solid fa-compress",
    badge: "Quantized",
    description: "Quantized MDX: smaller download with slightly lower quality",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: DEMUCS_NOTE,
    experimental: true,
  },
  {
    value: "mdx_extra_q",
    engine: "demucs",
    label: "Demucs · 4 stems (MDX extra quantized)",
    shortLabel: "MDX Extra Q",
    icon: "fa-solid fa-compress",
    badge: "Quantized",
    description: "Quantized MDX extra: smaller download with slightly lower quality",
    stems: ["vocals", "drums", "bass", "other"],
    estimatedTime: DEMUCS_ESTIMATE,
    note: DEMUCS_NOTE,
    experimental: true,
  },
  {
    value: "as_mdxnet_voc_ft",
    engine: "audio-separator",
    label: "Audio Separator · MDX-Net Voc FT",
    shortLabel: "MDX Voc FT",
    icon: "fa-solid fa-microphone-lines",
    description: "MDX-Net vocal-focused model: vocals and instrumental",
    stems: ["vocals", "other"],
    estimatedTime: AUDIO_SEPARATOR_ESTIMATE,
    note: AUDIO_SEPARATOR_NOTE,
    experimental: true,
  },
  {
    value: "as_mdxnet_inst_hq_3",
    engine: "audio-separator",
    label: "Audio Separator · MDX-Net Inst HQ 3",
    shortLabel: "MDX Inst HQ",
    icon: "fa-solid fa-wave-square",
    description: "MDX-Net instrumental-focused model: vocals and instrumental",
    stems: ["vocals", "other"],
    estimatedTime: AUDIO_SEPARATOR_ESTIMATE,
    note: AUDIO_SEPARATOR_NOTE,
    experimental: true,
  },
  {
    value: "as_kim_vocal_1",
    engine: "audio-separator",
    label: "Audio Separator · Kim Vocal 1",
    shortLabel: "Kim Vocal",
    icon: "fa-solid fa-music",
    description: "MDX-Net Kim vocal model: vocals and instrumental",
    stems: ["vocals", "other"],
    estimatedTime: AUDIO_SEPARATOR_ESTIMATE,
    note: AUDIO_SEPARATOR_NOTE,
    experimental: true,
  },
  {
    value: "as_vr_vocal_4",
    engine: "audio-separator",
    label: "Audio Separator · VR Vocal 4",
    shortLabel: "VR Vocal 4",
    icon: "fa-solid fa-headphones",
    description: "VR architecture vocal model: vocals and instrumental",
    stems: ["vocals", "other"],
    estimatedTime: AUDIO_SEPARATOR_ESTIMATE,
    note: AUDIO_SEPARATOR_NOTE,
    experimental: true,
  },
] as const satisfies readonly SeparationModelOption[];

export const SEPARATION_MODELS: readonly SeparationModelOption[] = MODEL_DEFINITIONS;

export function isSeparationModel(value: unknown): value is SeparationModel {
  return typeof value === "string" && SEPARATION_MODELS.some((model) => model.value === value);
}

export function isStemKind(value: unknown): value is StemKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(STEM_LABELS, value);
}

export function getSeparationModel(value: SeparationModel) {
  return SEPARATION_MODELS.find((model) => model.value === value);
}

export function modelsForEngine(engine: SeparationEngine) {
  return SEPARATION_MODELS.filter((model) => model.engine === engine);
}

export function separationEngineLabel(value: SeparationModel | null | undefined): string {
  if (!value) return "Spleeter";
  const engine = getSeparationModel(value)?.engine;
  return SEPARATION_ENGINES.find((candidate) => candidate.id === engine)?.label ?? "Spleeter";
}
