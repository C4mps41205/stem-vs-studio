from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Config:
    redis_url: str
    database_url: str
    s3_endpoint: str
    s3_region: str
    s3_bucket: str
    s3_access_key_id: str
    s3_secret_access_key: str
    s3_force_path_style: bool


def load_config() -> Config:
    return Config(
        redis_url=os.getenv("REDIS_URL", "redis://localhost:6379"),
        database_url=os.getenv("DATABASE_URL", "postgresql://svs:change_me_dev@postgres:5432/stem_vs_studio"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://minio:9000"),
        s3_region=os.getenv("S3_REGION", "us-east-1"),
        s3_bucket=os.getenv("S3_BUCKET", "stem-vs-studio"),
        s3_access_key_id=os.getenv("S3_ACCESS_KEY_ID", "minioadmin"),
        s3_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY", "minioadmin"),
        s3_force_path_style=os.getenv("S3_FORCE_PATH_STYLE", "true").lower() in ("true", "1", "yes"),
    )