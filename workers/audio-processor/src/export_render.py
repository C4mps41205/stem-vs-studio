from __future__ import annotations

import io
import json
import tempfile
import zipfile
from pathlib import Path
from typing import Any

import soundfile as sf

from .click import SAMPLE_RATE, TIMBRES, synthesize_click
from .config import load_config
from .errors import JobProcessingError
from .storage import download_to_path, upload_file


def parse_export_payload(raw: str) -> dict[str, Any]:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise JobProcessingError("invalid_payload", f"Payload is not valid JSON: {exc.msg}") from exc
    if not isinstance(payload, dict):
        raise JobProcessingError("invalid_payload", "Payload must be a JSON object")

    for key in ("jobId", "projectId", "userId", "timelineVersionId", "outputObjectKey", "bucket"):
        value = payload.get(key)
        if not isinstance(value, str) or not value.strip():
            raise JobProcessingError("invalid_payload", f"{key} is required")

    stems = payload.get("stems")
    if not isinstance(stems, list) or len(stems) == 0:
        raise JobProcessingError("invalid_payload", "stems must be a non-empty array")
    if len(stems) > 10:
        raise JobProcessingError("invalid_payload", "too many stems")

    processed_stems: list[dict[str, Any]] = []
    seen: set[str] = set()
    for stem in stems:
        if not isinstance(stem, dict):
            raise JobProcessingError("invalid_payload", "stem entry must be an object")
        name = stem.get("name")
        object_key = stem.get("objectKey")
        stem_kind = stem.get("stemKind")
        if not isinstance(name, str) or not name.strip():
            raise JobProcessingError("invalid_payload", "stem name is invalid")
        if not isinstance(object_key, str) or not object_key.strip():
            raise JobProcessingError("invalid_payload", "stem objectKey is required")
        if not isinstance(stem_kind, str) or not stem_kind.strip():
            raise JobProcessingError("invalid_payload", "stemKind is required")
        safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_", ".") else "_" for ch in name).strip("._")
        if not safe_name.lower().endswith(".wav"):
            safe_name = f"{safe_name or stem_kind}.wav"
        if safe_name.lower() in seen:
            raise JobProcessingError("invalid_payload", "duplicate stem name")
        seen.add(safe_name.lower())
        processed_stems.append({
            "name": safe_name,
            "objectKey": object_key,
            "stemKind": stem_kind,
        })

    click = payload.get("click")
    if not isinstance(click, dict):
        raise JobProcessingError("invalid_payload", "click settings are required")
    duration_ms = click.get("durationMs")
    if not isinstance(duration_ms, int) or duration_ms < 1000 or duration_ms > 900_000:
        raise JobProcessingError("invalid_payload", "click.durationMs must be between 1000 and 900000")
    bpm = click.get("bpm")
    if not isinstance(bpm, (int, float)) or bpm < 40 or bpm > 240:
        raise JobProcessingError("invalid_payload", "click.bpm must be between 40 and 240")
    ts_num = click.get("timeSignatureNum")
    ts_den = click.get("timeSignatureDen")
    if not isinstance(ts_num, int) or ts_num < 1 or ts_num > 16:
        raise JobProcessingError("invalid_payload", "click.timeSignatureNum is invalid")
    if not isinstance(ts_den, int) or ts_den < 1 or ts_den > 16:
        raise JobProcessingError("invalid_payload", "click.timeSignatureDen is invalid")
    beat_offset_ms = click.get("beatOffsetMs", 0)
    if not isinstance(beat_offset_ms, int) or beat_offset_ms < -60000 or beat_offset_ms > 60000:
        raise JobProcessingError("invalid_payload", "click.beatOffsetMs is invalid")
    settings = click.get("settings") or {}
    if not isinstance(settings, dict):
        raise JobProcessingError("invalid_payload", "click.settings must be an object")
    timbre = settings.get("timbre", "click")
    if timbre not in TIMBRES:
        raise JobProcessingError("invalid_payload", "click timbre is invalid")
    subdivision = settings.get("subdivision", "1")
    if subdivision not in ("1", "2", "4"):
        raise JobProcessingError("invalid_payload", "click subdivision is invalid")
    accent = settings.get("accent", True)
    if not isinstance(accent, bool):
        raise JobProcessingError("invalid_payload", "click accent is invalid")
    count_in_bars = settings.get("countInBars", 0)
    if not isinstance(count_in_bars, int) or count_in_bars < 0 or count_in_bars > 4:
        raise JobProcessingError("invalid_payload", "click countInBars is invalid")

    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "userId": payload["userId"],
        "timelineVersionId": payload["timelineVersionId"],
        "outputObjectKey": payload["outputObjectKey"],
        "bucket": payload["bucket"],
        "stems": processed_stems,
        "click": {
            "bpm": float(bpm),
            "timeSignatureNum": ts_num,
            "timeSignatureDen": ts_den,
            "durationMs": duration_ms,
            "beatOffsetMs": beat_offset_ms,
            "timbre": timbre,
            "subdivision": int(subdivision),
            "accent": accent,
            "countInBars": count_in_bars,
        },
    }


def _write_silence_wav(path: Path, duration_ms: int) -> None:
    import numpy as np

    samples = np.zeros(int(round(SAMPLE_RATE * duration_ms / 1000)), dtype=np.float32)
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), samples, SAMPLE_RATE, subtype="PCM_24")


def process_export(payload: dict[str, Any]) -> dict[str, Any]:
    config = load_config()
    if payload["bucket"] != config.s3_bucket:
        raise JobProcessingError("invalid_payload", "bucket does not match processor configuration")

    with tempfile.TemporaryDirectory(prefix="svs-export-") as tmp:
        root = Path(tmp)
        stems_dir = root / "stems"
        stems_dir.mkdir(parents=True, exist_ok=True)

        zip_path = root / "export.zip"
        with zipfile.ZipFile(zip_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
            for stem in payload["stems"]:
                dest = stems_dir / stem["name"]
                download_to_path(config, object_key=stem["objectKey"], destination=dest)
                zf.write(dest, arcname=f"stems/{stem['name']}")

            click = payload["click"]
            click_result = synthesize_click(
                bpm=click["bpm"],
                beats_per_bar=click["timeSignatureNum"],
                duration_ms=click["durationMs"],
                subdivision=click["subdivision"],
                accent=click["accent"],
                count_in_bars=click["countInBars"],
                timbre=click["timbre"],
                beat_offset_ms=click["beatOffsetMs"],
            )
            click_path = root / "click.wav"
            sf.write(str(click_path), click_result["samples"], SAMPLE_RATE, subtype="PCM_24")
            zf.write(click_path, arcname="click/click.wav")

            # Guide cues have no bundled audio assets in M1; export a documented silent guide.
            guide_path = root / "guide.wav"
            _write_silence_wav(guide_path, click["durationMs"])
            zf.write(guide_path, arcname="guide/guide.wav")

            manifest = {
                "format": "wav48_24_zip",
                "sampleRate": SAMPLE_RATE,
                "bitDepth": 24,
                "timelineVersionId": payload["timelineVersionId"],
                "durationMs": click["durationMs"],
                "stems": [{"name": s["name"], "stemKind": s["stemKind"]} for s in payload["stems"]],
                "guide": "silent (no cue assets bundled in M1)",
            }
            zf.writestr("manifest.json", json.dumps(manifest, indent=2))

        size_bytes = upload_file(
            config,
            source=zip_path,
            object_key=payload["outputObjectKey"],
            content_type="application/zip",
        )

    return {
        "objectKey": payload["outputObjectKey"],
        "bucket": config.s3_bucket,
        "sizeBytes": size_bytes,
        "format": "wav48_24_zip",
    }
