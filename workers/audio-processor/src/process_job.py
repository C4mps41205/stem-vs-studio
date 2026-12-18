from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path
from typing import Any
from uuid import UUID

from .audio import STEM_KIND_ORDER, StemOutput, convert_stem_to_pcm16, run_spleeter
from .config import Config, load_config
from .storage import download_to_path, upload_file
from .transcription import transcribe_audio
from .waveform import (
    MAX_WAVEFORM_BYTES,
    WAVEFORM_ALGORITHM,
    WAVEFORM_NORMALIZATION,
    WAVEFORM_VERSION,
    generate_waveform_peaks,
    waveform_object_key,
    write_waveform_peaks,
)


class JobProcessingError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Process an audio separation job payload.")
    parser.add_argument("--payload", required=True, help="JSON string with job payload")
    return parser.parse_args(argv)


def _load_json_object(raw: str) -> dict[str, Any]:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise JobProcessingError("invalid_payload", f"Payload is not valid JSON: {exc.msg}") from exc
    if not isinstance(payload, dict):
        raise JobProcessingError("invalid_payload", "Payload must be a JSON object")
    return payload


def parse_payload(raw: str) -> dict[str, Any]:
    payload = _load_json_object(raw)

    required = ["jobId", "projectId", "userId", "sourceObjectKey", "model"]
    missing = [
        key
        for key in required
        if not isinstance(payload.get(key), str) or not payload[key].strip()
    ]
    if missing:
        raise JobProcessingError("invalid_payload", f"Missing required payload fields: {', '.join(missing)}")

    model = str(payload["model"])
    if model not in {"2stems", "4stems", "5stems"}:
        raise JobProcessingError("invalid_payload", "model must be one of: 2stems, 4stems, 5stems")

    for key in ("jobId", "projectId", "userId"):
        try:
            UUID(payload[key])
        except ValueError as exc:
            raise JobProcessingError("invalid_payload", f"{key} must be a UUID") from exc

    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "userId": payload["userId"],
        "sourceObjectKey": payload["sourceObjectKey"],
        "model": model,
    }


def parse_transcription_payload(raw: str) -> dict[str, Any]:
    payload = _load_json_object(raw)

    required = ["jobId", "projectId", "userId", "sourceObjectKey"]
    missing = [
        key
        for key in required
        if not isinstance(payload.get(key), str) or not payload[key].strip()
    ]
    if missing:
        raise JobProcessingError("invalid_payload", f"Missing required payload fields: {', '.join(missing)}")

    for key in ("jobId", "projectId", "userId"):
        try:
            UUID(payload[key])
        except ValueError as exc:
            raise JobProcessingError("invalid_payload", f"{key} must be a UUID") from exc

    vocals_object_key = payload.get("vocalsObjectKey")
    if vocals_object_key is not None and (
        not isinstance(vocals_object_key, str) or not vocals_object_key.strip()
    ):
        raise JobProcessingError(
            "invalid_payload", "vocalsObjectKey must be a non-empty string when provided"
        )

    user_prefix = f"users/{payload['userId']}/"
    for key in ("sourceObjectKey", "vocalsObjectKey"):
        value = payload.get(key)
        if value is not None and not value.startswith(user_prefix):
            raise JobProcessingError(
                "invalid_payload", f"{key} must be inside the job user's storage prefix"
            )

    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "userId": payload["userId"],
        "sourceObjectKey": payload["sourceObjectKey"],
        "vocalsObjectKey": vocals_object_key,
    }


def stem_output_key(*, user_id: str, project_id: str, job_id: str, stem_kind: str) -> str:
    if stem_kind not in STEM_KIND_ORDER:
        raise JobProcessingError("invalid_stem", f"Unsupported stem kind: {stem_kind}")
    return f"users/{user_id}/projects/{project_id}/stems/{job_id}/{stem_kind}.wav"


def _upload_waveform(
    *,
    config: Config,
    audio_path: Path,
    audio_object_key: str,
    destination: Path,
    timeout_seconds: int,
) -> dict[str, Any]:
    try:
        waveform = generate_waveform_peaks(audio_path, timeout_seconds)
        encoded_size = write_waveform_peaks(destination, waveform)
    except TimeoutError:
        raise
    except RuntimeError as exc:
        raise JobProcessingError("waveform_generation_failed", str(exc)) from exc
    object_key = waveform_object_key(audio_object_key)
    size_bytes = upload_file(
        config, source=destination, object_key=object_key, content_type="application/json"
    )
    if size_bytes <= 0 or size_bytes > MAX_WAVEFORM_BYTES or size_bytes != encoded_size:
        raise JobProcessingError("waveform_upload_failed", "Uploaded waveform artifact has an invalid size")
    return {
        "audioObjectKey": audio_object_key,
        "objectKey": object_key,
        "bucket": config.s3_bucket,
        "sizeBytes": size_bytes,
        "mimeType": "application/json",
        "version": WAVEFORM_VERSION,
        "algorithm": WAVEFORM_ALGORITHM,
        "normalization": WAVEFORM_NORMALIZATION,
        "durationMs": waveform["durationMs"],
        "peakCount": len(waveform["peaks"]),
    }


def process(payload: dict[str, Any]) -> dict[str, Any]:
    config = load_config()
    job_id = payload["jobId"]
    project_id = payload["projectId"]
    user_id = payload["userId"]
    source_object_key = payload["sourceObjectKey"]
    model = payload["model"]

    with tempfile.TemporaryDirectory(prefix="svs-audio-") as tmp:
        tmp_dir = Path(tmp)
        source_name = Path(source_object_key).name or "source-audio"
        source_path = tmp_dir / "source" / source_name
        stems_dir = tmp_dir / "stems"

        downloaded_bytes = download_to_path(config, object_key=source_object_key, destination=source_path)
        if downloaded_bytes <= 0:
            raise JobProcessingError("source_download_failed", "Downloaded source file is empty")

        stem_outputs = run_spleeter(
            job_id=job_id,
            input_path=source_path,
            output_dir=stems_dir,
            model=model,
            timeout_seconds=config.process_timeout_seconds,
        )

        # Convert Spleeter's 32-bit float stems to 16-bit PCM so playback is lighter.
        converted_dir = tmp_dir / "converted"
        converted_outputs: list[StemOutput] = []
        for stem in stem_outputs:
            converted_path = converted_dir / f"{stem.stem_kind}.wav"
            try:
                convert_stem_to_pcm16(
                    stem.file_path,
                    converted_path,
                    timeout_seconds=config.process_timeout_seconds,
                )
            except TimeoutError as exc:
                raise JobProcessingError("processing_timeout", str(exc)) from exc
            except RuntimeError as exc:
                raise JobProcessingError("stem_conversion_failed", str(exc)) from exc
            converted_outputs.append(
                StemOutput(
                    stem_kind=stem.stem_kind,
                    display_name=stem.display_name,
                    file_path=converted_path,
                )
            )
        stem_outputs = converted_outputs

        output_waveforms = [
            _upload_waveform(
                config=config,
                audio_path=source_path,
                audio_object_key=source_object_key,
                destination=tmp_dir / "waveforms" / "source.json",
                timeout_seconds=config.process_timeout_seconds,
            )
        ]
        output_stems: list[dict[str, Any]] = []
        for stem in stem_outputs:
            object_key = stem_output_key(
                user_id=user_id, project_id=project_id, job_id=job_id, stem_kind=stem.stem_kind
            )
            size_bytes = upload_file(
                config, source=stem.file_path, object_key=object_key, content_type="audio/wav"
            )
            if size_bytes <= 0:
                raise JobProcessingError("stem_upload_failed", f"Uploaded stem is empty: {stem.stem_kind}")
            output_stems.append(
                {
                    "stemKind": stem.stem_kind,
                    "name": stem.display_name,
                    "objectKey": object_key,
                    "bucket": config.s3_bucket,
                    "sizeBytes": size_bytes,
                    "mimeType": "audio/wav",
                }
            )
            output_waveforms.append(
                _upload_waveform(
                    config=config,
                    audio_path=stem.file_path,
                    audio_object_key=object_key,
                    destination=tmp_dir / "waveforms" / f"{stem.stem_kind}.json",
                    timeout_seconds=config.process_timeout_seconds,
                )
            )

    return {
        "model": model,
        "sourceObjectKey": source_object_key,
        "stems": output_stems,
        "waveforms": output_waveforms,
    }


def process_transcription(payload: dict[str, Any]) -> dict[str, Any]:
    config = load_config()
    # Prefer the isolated vocals stem for lyric clarity; fall back to the mix.
    audio_object_key = payload.get("vocalsObjectKey") or payload["sourceObjectKey"]

    with tempfile.TemporaryDirectory(prefix="svs-lyrics-") as tmp:
        audio_name = Path(audio_object_key).name or "audio"
        audio_path = Path(tmp) / "audio" / audio_name
        downloaded_bytes = download_to_path(
            config, object_key=audio_object_key, destination=audio_path
        )
        if downloaded_bytes <= 0:
            raise JobProcessingError("source_download_failed", "Downloaded audio file is empty")

        try:
            return transcribe_audio(
                audio_path,
                model_size=config.whisper_model_size,
                model_dir=config.whisper_model_dir,
                timeout_seconds=config.process_timeout_seconds,
            )
        except TimeoutError as exc:
            raise JobProcessingError("processing_timeout", str(exc)) from exc
        except Exception as exc:
            raise JobProcessingError("transcription_failed", str(exc)[:2000]) from exc


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv or sys.argv[1:])
    try:
        payload = parse_payload(args.payload)
        result = process(payload)
        print(json.dumps({"ok": True, "jobId": payload["jobId"], "output": result}, ensure_ascii=True))
        return 0
    except JobProcessingError as exc:
        print(
            json.dumps(
                {"ok": False, "errorCode": exc.code, "errorMessage": exc.message},
                ensure_ascii=True,
            ),
            file=sys.stderr,
        )
        return 1
    except Exception as exc:
        print(
            json.dumps(
                {"ok": False, "errorCode": "separation_failed", "errorMessage": str(exc)},
                ensure_ascii=True,
            ),
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())