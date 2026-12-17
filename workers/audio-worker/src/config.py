from __future__ import annotations

import os
from dataclasses import dataclass


def _required(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Config:
    database_url: str
    redis_url: str
    s3_endpoint: str
    s3_region: str
    s3_bucket: str
    s3_access_key_id: str
    s3_secret_access_key: str
    s3_force_path_style: bool
    worker_concurrency: int


def load_config() -> Config:
    concurrency_raw = os.getenv("WORKER_CONCURRENCY", "1").strip() or "1"
    try:
        concurrency = int(concurrency_raw)
    except ValueError as exc:
        raise RuntimeError("WORKER_CONCURRENCY must be an integer") from exc
    if concurrency < 1:
        raise RuntimeError("WORKER_CONCURRENCY must be >= 1")

    return Config(
        database_url=_required("DATABASE_URL"),
        redis_url=_required("REDIS_URL"),
        s3_endpoint=_required("S3_ENDPOINT"),
        s3_region=os.getenv("S3_REGION", "us-east-1").strip() or "us-east-1",
        s3_bucket=_required("S3_BUCKET"),
        s3_access_key_id=_required("S3_ACCESS_KEY_ID"),
        s3_secret_access_key=_required("S3_SECRET_ACCESS_KEY"),
        s3_force_path_style=_bool("S3_FORCE_PATH_STYLE", True),
        worker_concurrency=concurrency,
    )
