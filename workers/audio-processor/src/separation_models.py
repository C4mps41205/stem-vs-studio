from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

SeparationEngine = Literal["spleeter", "demucs", "audio-separator"]


@dataclass(frozen=True)
class SeparationModel:
    """A separation preset exposed by the API.

    ``id`` is the stable model identifier stored in job payloads and the API
    contract. ``engine_model`` is the model name understood by the underlying
    engine. To add a new model, add an entry to ``SPLEETER_MODELS`` or
    ``DEMUCS_MODELS`` (or a new engine tuple) and register its runner in
    ``audio._ENGINE_RUNNERS``.
    """

    id: str
    engine: SeparationEngine
    engine_model: str
    stems: tuple[str, ...]
    # Canonical stem kind emitted as the engine's primary output. Only needed
    # by engines that name outputs by role instead of by stem (audio-separator).
    primary_stem: str | None = None


SPLEETER_MODELS: tuple[SeparationModel, ...] = (
    SeparationModel(
        id="2stems",
        engine="spleeter",
        engine_model="spleeter:2stems",
        stems=("vocals", "other"),
    ),
    SeparationModel(
        id="4stems",
        engine="spleeter",
        engine_model="spleeter:4stems",
        stems=("vocals", "drums", "bass", "other"),
    ),
    SeparationModel(
        id="5stems",
        engine="spleeter",
        engine_model="spleeter:5stems",
        stems=("vocals", "drums", "bass", "piano", "other"),
    ),
)

DEMUCS_MODELS: tuple[SeparationModel, ...] = (
    SeparationModel(
        id="htdemucs",
        engine="demucs",
        engine_model="htdemucs",
        stems=("vocals", "drums", "bass", "other"),
    ),
    SeparationModel(
        id="htdemucs_ft",
        engine="demucs",
        engine_model="htdemucs_ft",
        stems=("vocals", "drums", "bass", "other"),
    ),
    SeparationModel(
        id="htdemucs_6s",
        engine="demucs",
        engine_model="htdemucs_6s",
        stems=("vocals", "drums", "bass", "guitar", "piano", "other"),
    ),
    SeparationModel(
        id="hdemucs_mmi",
        engine="demucs",
        engine_model="hdemucs_mmi",
        stems=("vocals", "drums", "bass", "other"),
    ),
    SeparationModel(
        id="mdx",
        engine="demucs",
        engine_model="mdx",
        stems=("vocals", "drums", "bass", "other"),
    ),
    SeparationModel(
        id="mdx_extra",
        engine="demucs",
        engine_model="mdx_extra",
        stems=("vocals", "drums", "bass", "other"),
    ),
    SeparationModel(
        id="mdx_q",
        engine="demucs",
        engine_model="mdx_q",
        stems=("vocals", "drums", "bass", "other"),
    ),
    SeparationModel(
        id="mdx_extra_q",
        engine="demucs",
        engine_model="mdx_extra_q",
        stems=("vocals", "drums", "bass", "other"),
    ),
)

AUDIO_SEPARATOR_MODELS: tuple[SeparationModel, ...] = (
    SeparationModel(
        id="as_mdxnet_voc_ft",
        engine="audio-separator",
        engine_model="UVR-MDX-NET-Voc_FT.onnx",
        stems=("vocals", "other"),
        primary_stem="vocals",
    ),
    SeparationModel(
        id="as_mdxnet_inst_hq_3",
        engine="audio-separator",
        engine_model="UVR-MDX-NET-Inst_HQ_3.onnx",
        stems=("vocals", "other"),
        primary_stem="other",
    ),
    SeparationModel(
        id="as_kim_vocal_1",
        engine="audio-separator",
        engine_model="Kim_Vocal_1.onnx",
        stems=("vocals", "other"),
        primary_stem="vocals",
    ),
    SeparationModel(
        id="as_vr_vocal_4",
        engine="audio-separator",
        engine_model="4_HP-Vocal-UVR.pth",
        stems=("vocals", "other"),
        primary_stem="vocals",
    ),
)

SEPARATION_MODELS: dict[str, SeparationModel] = {
    model.id: model for model in (*SPLEETER_MODELS, *DEMUCS_MODELS, *AUDIO_SEPARATOR_MODELS)
}
SEPARATION_MODEL_IDS: tuple[str, ...] = tuple(SEPARATION_MODELS)


def get_separation_model(model_id: str) -> SeparationModel:
    model = SEPARATION_MODELS.get(model_id)
    if model is None:
        raise ValueError(f"Unsupported separation model: {model_id}")
    return model
