from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    s3_endpoint: str
    s3_region: str
    s3_bucket: str
    s3_access_key_id: str
    s3_secret_access_key: str
    s3_force_path_style: bool
    process_timeout_seconds: int
    whisper_model_size: str = "small"
    whisper_model_dir: str = "/models/whisper"


def _positive_int(name: str, default: int) -> int:
    value = int(os.getenv(name, str(default)))
    if value < 1:
        raise ValueError(f"{name} must be a positive integer")
    return value


def load_config() -> Config:
    return Config(
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://minio:9000"),
        s3_region=os.getenv("S3_REGION", "us-east-1"),
        s3_bucket=os.getenv("S3_BUCKET", "stem-vs-studio"),
        s3_access_key_id=os.getenv("S3_ACCESS_KEY_ID", "minioadmin"),
        s3_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY", "minioadmin"),
        s3_force_path_style=os.getenv("S3_FORCE_PATH_STYLE", "true").lower() in ("true", "1", "yes"),
        process_timeout_seconds=_positive_int("PROCESSOR_TIMEOUT_SECONDS", 900),
        whisper_model_size=os.getenv("WHISPER_MODEL_SIZE", "small").strip() or "small",
        whisper_model_dir=os.getenv("WHISPER_MODEL_DIR", "/models/whisper").strip()
        or "/models/whisper",
    )