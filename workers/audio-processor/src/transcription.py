from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

DEFAULT_MODEL_SIZE = "small"
DEFAULT_MODEL_DIR = "/models/whisper"

_MODEL_CACHE: dict[tuple[str, str], Any] = {}
_MODEL_LOCK = threading.Lock()


def _whisper_model(model_size: str, model_dir: str) -> Any:
    """Load (and cache) a CPU/int8 faster-whisper model.

    faster-whisper is imported lazily so the rest of the processor (and its
    unit tests) work without the speech-to-text dependencies installed.
    """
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


def transcribe_audio(
    audio_path: Path,
    *,
    model_size: str,
    model_dir: str,
    timeout_seconds: int,
) -> dict[str, Any]:
    """Transcribe an audio file and return language plus millisecond segments."""
    model = _whisper_model(model_size, model_dir)
    deadline = time.monotonic() + timeout_seconds
    segments_iter, info = model.transcribe(
        str(audio_path),
        beam_size=5,
        vad_filter=True,
        condition_on_previous_text=False,
    )

    language = getattr(info, "language", None)
    segments: list[dict[str, Any]] = []
    for segment in segments_iter:
        if time.monotonic() > deadline:
            raise TimeoutError(
                f"Transcription exceeded the {timeout_seconds}-second processing limit"
            )
        text = str(segment.text).strip()
        if not text:
            continue
        start_ms = max(0, round(float(segment.start) * 1000))
        end_ms = max(start_ms, round(float(segment.end) * 1000))
        segments.append({"startMs": start_ms, "endMs": end_ms, "text": text})

    return {
        "language": str(language) if language else None,
        "segments": segments,
        "text": "\n".join(segment["text"] for segment in segments),
    }
