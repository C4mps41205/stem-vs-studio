from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path
from typing import Any

from . import db
from .audio import STEM_DISPLAY_NAMES, STEM_KIND_ORDER, run_spleeter
from .config import load_config
from .storage import download_to_path, upload_file


class JobProcessingError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Process an audio separation job payload.")
    parser.add_argument("--payload", required=True, help="JSON string with job payload")
    return parser.parse_args(argv)


def _parse_payload(raw: str) -> dict[str, Any]:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise JobProcessingError("invalid_payload", f"Payload is not valid JSON: {exc.msg}") from exc
    if not isinstance(payload, dict):
        raise JobProcessingError("invalid_payload", "Payload must be a JSON object")

    required = ["jobId", "projectId", "userId", "sourceObjectKey", "model"]
    missing = [key for key in required if not str(payload.get(key, "")).strip()]
    if missing:
        raise JobProcessingError("invalid_payload", f"Missing required payload fields: {', '.join(missing)}")

    model = str(payload["model"])
    if model not in {"2stems", "4stems", "5stems"}:
        raise JobProcessingError("invalid_payload", "model must be one of: 2stems, 4stems, 5stems")

    return {
        "jobId": str(payload["jobId"]),
        "projectId": str(payload["projectId"]),
        "userId": str(payload["userId"]),
        "sourceObjectKey": str(payload["sourceObjectKey"]),
        "model": model,
    }


def _stem_output_key(*, user_id: str, project_id: str, job_id: str, stem_kind: str) -> str:
    safe_stem = stem_kind.lower().replace(" ", "_")
    return f"users/{user_id}/projects/{project_id}/stems/{job_id}/{safe_stem}.wav"


def process(payload: dict[str, Any]) -> dict[str, Any]:
    config = load_config()
    job_id = payload["jobId"]
    project_id = payload["projectId"]
    user_id = payload["userId"]
    source_object_key = payload["sourceObjectKey"]
    model = payload["model"]

    with db.connect(config) as conn:
        job = db.fetch_job(conn, job_id)
        if not job:
            raise JobProcessingError("job_not_found", f"Job not found: {job_id}")
        if str(job.get("project_id")) != project_id or str(job.get("user_id")) != user_id:
            raise JobProcessingError("job_payload_mismatch", "Job payload does not match job record")
        if str(job.get("type")) != "separate":
            raise JobProcessingError("invalid_job_type", "Job type must be 'separate'")

        db.mark_job_running(conn, job_id)

    try:
        with tempfile.TemporaryDirectory(prefix="svs-audio-") as tmp:
            tmp_dir = Path(tmp)
            source_name = Path(source_object_key).name or "source-audio"
            source_path = tmp_dir / "source" / source_name
            stems_dir = tmp_dir / "stems"

            downloaded_bytes = download_to_path(config, object_key=source_object_key, destination=source_path)
            if downloaded_bytes <= 0:
                raise JobProcessingError("source_download_failed", "Downloaded source file is empty")

            with db.connect(config) as conn:
                db.mark_source_uploaded(conn, source_object_key=source_object_key, bucket=config.s3_bucket)

            stem_outputs = run_spleeter(input_path=source_path, output_dir=stems_dir, model=model)

            output_stems: list[dict[str, Any]] = []
            with db.connect(config) as conn:
                for index, stem in enumerate(stem_outputs):
                    object_key = _stem_output_key(
                        user_id=user_id, project_id=project_id, job_id=job_id, stem_kind=stem.stem_kind
                    )
                    size_bytes = upload_file(
                        config, source=stem.file_path, object_key=object_key, content_type="audio/wav"
                    )
                    file_id = db.upsert_stem_file_and_track(
                        conn,
                        project_id=project_id,
                        user_id=user_id,
                        bucket=config.s3_bucket,
                        object_key=object_key,
                        stem_kind=stem.stem_kind,
                        display_name=stem.display_name,
                        display_order=STEM_KIND_ORDER.get(stem.stem_kind, 100 + index),
                        size_bytes=size_bytes,
                    )
                    output_stems.append(
                        {
                            "stemKind": stem.stem_kind,
                            "name": stem.display_name,
                            "objectKey": object_key,
                            "bucket": config.s3_bucket,
                            "fileObjectId": file_id,
                            "sizeBytes": size_bytes,
                            "mimeType": "audio/wav",
                        }
                    )

                output_json = {
                    "model": model,
                    "sourceObjectKey": source_object_key,
                    "stems": output_stems,
                }
                db.mark_job_succeeded(conn, job_id=job_id, project_id=project_id, output_json=output_json)

            return output_json

    except JobProcessingError as exc:
        with db.connect(config) as conn:
            db.mark_job_failed(conn, job_id=job_id, project_id=project_id, error_code=exc.code, error_message=exc.message)
        raise
    except Exception as exc:
        with db.connect(config) as conn:
            db.mark_job_failed(
                conn,
                job_id=job_id,
                project_id=project_id,
                error_code="separation_failed",
                error_message=str(exc),
            )
        raise


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv or sys.argv[1:])
    try:
        payload = _parse_payload(args.payload)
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
