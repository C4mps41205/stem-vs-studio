from __future__ import annotations

import json
import math
import tempfile
import threading
import time
from pathlib import Path
from typing import Any
from uuid import UUID

from .audio import run_spleeter
from .config import Config, load_config
from .errors import JobProcessingError
from .separation_models import get_separation_model
from .storage import download_to_path

_MODEL_CACHE: dict[tuple[str, str], Any] = {}
_MODEL_LOCK = threading.Lock()
NO_SPEECH_HARD_THRESHOLD = 0.95
LOW_LOGPROB_THRESHOLD = -1.0


def _whisper_model(model_size: str, model_dir: str) -> Any:
    key = (model_size, model_dir)
    with _MODEL_LOCK:
        model = _MODEL_CACHE.get(key)
        if model is None:
            from faster_whisper import WhisperModel

            model = WhisperModel(
                model_size,
                device="cpu",
                compute_type="int8",
                download_root=model_dir,
            )
            _MODEL_CACHE[key] = model
        return model


def _round_ms(seconds: float) -> int:
    return max(0, round(float(seconds) * 1000))


def transcribe_vocals(
    audio_path: Path,
    *,
    model_size: str,
    model_dir: str,
    timeout_seconds: int,
) -> dict[str, Any]:
    model = _whisper_model(model_size, model_dir)
    deadline = time.monotonic() + timeout_seconds
    segments_iter, info = model.transcribe(
        str(audio_path),
        beam_size=5,
        vad_filter=True,
        condition_on_previous_text=False,
        word_timestamps=True,
    )

    segments: list[dict[str, Any]] = []
    for segment in segments_iter:
        if time.monotonic() > deadline:
            raise TimeoutError(
                f"Transcription exceeded the {timeout_seconds}-second processing limit"
            )
        text = str(segment.text).strip()
        if not text:
            continue
        average_log_probability = float(getattr(segment, "avg_logprob", -2.0))
        no_speech_probability = float(getattr(segment, "no_speech_prob", 0.0))
        if (
            no_speech_probability > NO_SPEECH_HARD_THRESHOLD
            and average_log_probability < LOW_LOGPROB_THRESHOLD
        ):
            continue
        start_ms = _round_ms(segment.start)
        end_ms = max(start_ms, _round_ms(segment.end))
        words = []
        for word in getattr(segment, "words", None) or []:
            word_text = str(word.word).strip()
            if not word_text:
                continue
            word_start = max(start_ms, _round_ms(word.start))
            word_end = max(word_start, _round_ms(word.end))
            words.append(
                {
                    "startMs": word_start,
                    "endMs": word_end,
                    "text": word_text,
                    "probability": round(
                        max(0.0, min(1.0, float(getattr(word, "probability", 0.0)))), 4
                    ),
                }
            )
        segments.append(
            {
                "startMs": start_ms,
                "endMs": end_ms,
                "text": text,
                "confidence": round(
                    max(0.0, min(1.0, math.exp(average_log_probability))), 4
                ),
                "words": words,
            }
        )

    language = getattr(info, "language", None)
    return {
        "model": f"faster-whisper-{model_size}",
        "language": str(language) if language else None,
        "segments": segments,
        "text": "\n".join(segment["text"] for segment in segments),
        "durationMs": segments[-1]["endMs"] if segments else 0,
    }


def _download_audio(config: Config, object_key: str, destination: Path) -> Path:
    size = download_to_path(config, object_key=object_key, destination=destination)
    if size <= 0:
        raise JobProcessingError("source_download_failed", "Downloaded audio file is empty")
    return destination


def isolate_vocals(
    payload: dict[str, Any],
    config: Config,
    work_dir: Path,
    *,
    timeout_seconds: int,
) -> tuple[Path, bool]:
    """Return the vocals stem, reusing an existing stem when provided."""
    vocals_object_key = payload.get("vocalsObjectKey")
    if isinstance(vocals_object_key, str) and vocals_object_key.strip():
        name = Path(vocals_object_key).name or "vocals.wav"
        return (
            _download_audio(config, vocals_object_key, work_dir / "vocals" / name),
            False,
        )

    source_name = Path(payload["sourceObjectKey"]).name or "source-audio"
    source_path = _download_audio(
        config, payload["sourceObjectKey"], work_dir / "source" / source_name
    )
    stems = run_spleeter(
        job_id=payload["jobId"],
        input_path=source_path,
        output_dir=work_dir / "spleeter",
        model=get_separation_model("2stems"),
        timeout_seconds=timeout_seconds,
    )
    vocals = next((stem for stem in stems if stem.stem_kind == "vocals"), None)
    if vocals is None:
        raise JobProcessingError("transcription_failed", "Spleeter did not produce a vocals stem")
    return vocals.file_path, True


def analyze_lyrics(
    audio_path: Path,
    *,
    model_size: str,
    model_dir: str,
    timeout_seconds: int,
) -> dict[str, Any]:
    return transcribe_vocals(
        audio_path,
        model_size=model_size,
        model_dir=model_dir,
        timeout_seconds=timeout_seconds,
    )


def parse_lyrics_payload(raw: str) -> dict[str, Any]:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise JobProcessingError("invalid_payload", f"Payload is not valid JSON: {exc.msg}") from exc
    if not isinstance(payload, dict):
        raise JobProcessingError("invalid_payload", "Payload must be a JSON object")
    for key in ("jobId", "projectId", "userId"):
        value = payload.get(key)
        if not isinstance(value, str) or not value.strip():
            raise JobProcessingError("invalid_payload", f"Missing required payload field: {key}")
        try:
            UUID(value)
        except ValueError as exc:
            raise JobProcessingError("invalid_payload", f"{key} must be a UUID") from exc
    source = payload.get("sourceObjectKey")
    if not isinstance(source, str) or not source.strip():
        raise JobProcessingError("invalid_payload", "Missing required payload field: sourceObjectKey")
    vocals = payload.get("vocalsObjectKey")
    if vocals is not None and (not isinstance(vocals, str) or not vocals.strip()):
        raise JobProcessingError(
            "invalid_payload", "vocalsObjectKey must be a non-empty string when provided"
        )
    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "userId": payload["userId"],
        "sourceObjectKey": source,
        "vocalsObjectKey": vocals,
    }


def process_lyrics(payload: dict[str, Any]) -> dict[str, Any]:
    config = load_config()
    deadline = time.monotonic() + config.process_timeout_seconds
    with tempfile.TemporaryDirectory(prefix="svs-lyrics-") as temporary:
        work_dir = Path(temporary)
        vocals_path, isolated = isolate_vocals(
            payload,
            config,
            work_dir,
            timeout_seconds=max(1, int(deadline - time.monotonic())),
        )
        analysis = analyze_lyrics(
            vocals_path,
            model_size=config.whisper_model_size,
            model_dir=config.whisper_model_dir,
            timeout_seconds=max(1, int(deadline - time.monotonic())),
        )
    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "sourceObjectKey": payload["sourceObjectKey"],
        "vocalsObjectKey": payload.get("vocalsObjectKey"),
        "vocalsIsolated": isolated,
        **analysis,
    }
