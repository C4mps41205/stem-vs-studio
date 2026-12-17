from __future__ import annotations

from pathlib import Path

from .config import Config


def build_s3_client(config: Config):
    import boto3
    from botocore.config import Config as BotoConfig

    return boto3.client(
        "s3",
        endpoint_url=config.s3_endpoint,
        region_name=config.s3_region,
        aws_access_key_id=config.s3_access_key_id,
        aws_secret_access_key=config.s3_secret_access_key,
        config=BotoConfig(s3={"addressing_style": "path" if config.s3_force_path_style else "auto"}),
    )


def download_to_path(config: Config, *, object_key: str, destination: Path) -> int:
    client = build_s3_client(config)
    destination.parent.mkdir(parents=True, exist_ok=True)
    client.download_file(config.s3_bucket, object_key, str(destination))
    return destination.stat().st_size


def upload_file(config: Config, *, source: Path, object_key: str, content_type: str) -> int:
    client = build_s3_client(config)
    size_bytes = source.stat().st_size
    client.upload_file(
        str(source),
        config.s3_bucket,
        object_key,
        ExtraArgs={"ContentType": content_type},
    )
    return size_bytes