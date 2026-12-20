from __future__ import annotations

import json
import math
import tempfile
from pathlib import Path
from typing import Any
from uuid import UUID

from .config import load_config
from .errors import JobProcessingError
from .storage import download_to_path

SAMPLE_RATE = 22050
MIN_DURATION_SECONDS = 2.0
# Bounds decoded memory and analysis time; longer files are analysed on their
# leading window (the API caps uploads at 100 MB but decoded duration is not bounded).
MAX_ANALYSIS_SECONDS = 900
METER_CANDIDATES = (2, 3, 4, 6)
METER_TO_SIGNATURE = {2: (2, 4), 3: (3, 4), 4: (4, 4), 6: (6, 8)}
TEMPO_MAP_WINDOW_BEATS = 8
TEMPO_MAP_MIN_CHANGE_BPM = 1.5


def parse_tempo_payload(raw: str) -> dict[str, Any]:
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

    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "userId": payload["userId"],
        "sourceObjectKey": source,
    }


def estimate_meter(beat_strengths: list[float]) -> tuple[int, float]:
    """Estimate the bar length from accent periodicity over beat strengths.

    Returns (meter, confidence). Falls back to 4/4 when the signal is too short
    or no candidate clearly stands out.
    """
    if len(beat_strengths) < 4 * min(METER_CANDIDATES):
        return 4, 0.0
    if not any(strength > 0 for strength in beat_strengths):
        return 4, 0.0

    best_meter = 4
    best_score = 0.0
    for meter in METER_CANDIDATES:
        accented = [beat_strengths[index] for index in range(0, len(beat_strengths), meter)]
        others = [
            beat_strengths[index]
            for index in range(len(beat_strengths))
            if index % meter != 0
        ]
        if not accented or not others:
            continue
        accented_mean = sum(accented) / len(accented)
        others_mean = sum(others) / len(others)
        if others_mean <= 0:
            continue
        score = (accented_mean - others_mean) / max(accented_mean, others_mean)
        if score > best_score:
            best_meter = meter
            best_score = score

    if best_score < 0.15:
        return 4, max(0.0, round(best_score, 3))
    return best_meter, round(best_score, 3)


def build_tempo_map(beat_times: list[float], signature: tuple[int, int]) -> list[dict[str, Any]]:
    if len(beat_times) < 2:
        return []
    entries: list[dict[str, Any]] = []
    last_bpm: float | None = None
    for start in range(0, len(beat_times) - 1, TEMPO_MAP_WINDOW_BEATS):
        window = beat_times[start : start + TEMPO_MAP_WINDOW_BEATS + 1]
        if len(window) < 2:
            break
        intervals = [window[index + 1] - window[index] for index in range(len(window) - 1)]
        intervals = [value for value in intervals if value > 0]
        if not intervals:
            continue
        median_interval = sorted(intervals)[len(intervals) // 2]
        bpm = round(60.0 / median_interval, 2)
        if last_bpm is None or abs(bpm - last_bpm) >= TEMPO_MAP_MIN_CHANGE_BPM:
            entries.append(
                {
                    "positionMs": int(round(window[0] * 1000)),
                    "bpm": bpm,
                    "timeSignatureNum": signature[0],
                    "timeSignatureDen": signature[1],
                }
            )
            last_bpm = bpm
    return entries


def analyze_tempo(audio_path: Path) -> dict[str, Any]:
    import librosa
    import numpy as np

    try:
        samples, sample_rate = librosa.load(
            str(audio_path), sr=SAMPLE_RATE, mono=True, duration=MAX_ANALYSIS_SECONDS
        )
    except Exception as exc:  # librosa/audioread raise several error types
        raise JobProcessingError("invalid_audio", f"Audio could not be decoded: {exc}") from exc

    duration_seconds = float(len(samples)) / float(sample_rate or SAMPLE_RATE)
    if duration_seconds < MIN_DURATION_SECONDS:
        raise JobProcessingError(
            "invalid_audio",
            f"Audio is too short for tempo analysis ({duration_seconds:.2f}s < {MIN_DURATION_SECONDS}s)",
        )

    onset_envelope = librosa.onset.onset_strength(y=samples, sr=sample_rate)
    tempo_value, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_envelope, sr=sample_rate
    )
    tempo_candidates = np.atleast_1d(np.asarray(tempo_value, dtype=float))
    bpm = float(tempo_candidates[0]) if tempo_candidates.size else 0.0
    if not math.isfinite(bpm) or bpm <= 0:
        raise JobProcessingError("tempo_detection_failed", "No stable tempo was found in this audio")

    beat_times = [float(value) for value in librosa.frames_to_time(beat_frames, sr=sample_rate)]
    if len(beat_times) < 2:
        raise JobProcessingError("tempo_detection_failed", "No beats were detected in this audio")
    strengths = [float(onset_envelope[min(int(frame), len(onset_envelope) - 1)]) for frame in beat_frames]
    meter, meter_confidence = estimate_meter(strengths)
    signature = METER_TO_SIGNATURE[meter]
    tempo_map = build_tempo_map(beat_times, signature)

    intervals = [beat_times[index + 1] - beat_times[index] for index in range(len(beat_times) - 1)]
    intervals = [value for value in intervals if value > 0]
    regularity = 0.0
    if intervals:
        mean_interval = sum(intervals) / len(intervals)
        variance = sum((value - mean_interval) ** 2 for value in intervals) / len(intervals)
        deviation = math.sqrt(variance) / mean_interval if mean_interval > 0 else 1.0
        regularity = max(0.0, min(1.0, 1.0 - deviation))

    return {
        "bpm": round(bpm, 2),
        "timeSignatureNum": signature[0],
        "timeSignatureDen": signature[1],
        "beatOffsetMs": int(round(beat_times[0] * 1000)) if beat_times else 0,
        "tempoMap": tempo_map,
        "beatCount": len(beat_times),
        "durationMs": int(round(duration_seconds * 1000)),
        "confidence": round(max(0.0, min(1.0, (regularity + meter_confidence) / 2)), 3),
    }


def process_tempo(payload: dict[str, Any]) -> dict[str, Any]:
    config = load_config()
    with tempfile.TemporaryDirectory(prefix="svs-tempo-") as tmp:
        source_name = Path(payload["sourceObjectKey"]).name
        if not source_name or source_name in (".", ".."):
            source_name = "source-audio"
        source_path = Path(tmp) / "source" / source_name
        downloaded_bytes = download_to_path(
            config, object_key=payload["sourceObjectKey"], destination=source_path
        )
        if downloaded_bytes <= 0:
            raise JobProcessingError("source_download_failed", "Downloaded source file is empty")
        analysis = analyze_tempo(source_path)
    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "sourceObjectKey": payload["sourceObjectKey"],
        **analysis,
    }
