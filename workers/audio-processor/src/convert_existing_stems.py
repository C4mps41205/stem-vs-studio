"""Convert already-processed float stems to 16-bit PCM WAV in place.

Projects separated before the 16-bit conversion still store 32-bit float stems.
Run this inside the audio-processor image (it has ffmpeg and the Python deps):

    python -m src.convert_existing_stems --prefix users/<userId>/projects/<projectId>/stems/<jobId>/

The audio object keys are preserved, so the API and web app need no changes.
Waveform artifacts are regenerated from the converted audio unless
--skip-waveform is passed.
"""
from __future__ import annotations

import argparse
import tempfile
from pathlib import Path

from .audio import convert_stem_to_pcm16
from .config import load_config
from .storage import build_s3_client, download_to_path, upload_file
from .waveform import generate_waveform_peaks, waveform_object_key, write_waveform_peaks


def list_wav_keys(client, bucket: str, prefix: str) -> list[str]:
    keys: list[str] = []
    paginator = client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
        for item in page.get("Contents", []):
            key = item["Key"]
            if key.endswith(".wav"):
                keys.append(key)
    return sorted(keys)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Convert existing float stems to 16-bit PCM in place."
    )
    parser.add_argument(
        "--prefix",
        required=True,
        help="S3 key prefix, e.g. users/<userId>/projects/<projectId>/stems/<jobId>/",
    )
    parser.add_argument(
        "--skip-waveform",
        action="store_true",
        help="Only convert audio; do not regenerate waveform artifacts.",
    )
    args = parser.parse_args(argv)

    config = load_config()
    client = build_s3_client(config)
    keys = list_wav_keys(client, config.s3_bucket, args.prefix)
    if not keys:
        print(f"No WAV objects found under {args.prefix}")
        return 1

    converted = 0
    with tempfile.TemporaryDirectory(prefix="svs-convert-") as tmp:
        tmp_dir = Path(tmp)
        for key in keys:
            source = tmp_dir / "source.wav"
            target = tmp_dir / "converted.wav"
            download_to_path(config, object_key=key, destination=source)
            convert_stem_to_pcm16(source, target, timeout_seconds=config.process_timeout_seconds)
            before = source.stat().st_size
            after = upload_file(config, source=target, object_key=key, content_type="audio/wav")
            if not args.skip_waveform:
                waveform = generate_waveform_peaks(target, config.process_timeout_seconds)
                artifact = tmp_dir / "waveform.json"
                write_waveform_peaks(artifact, waveform)
                upload_file(
                    config,
                    source=artifact,
                    object_key=waveform_object_key(key),
                    content_type="application/json",
                )
            print(f"{key}: {before} -> {after} bytes")
            converted += 1

    print(f"Converted {converted} stem(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
