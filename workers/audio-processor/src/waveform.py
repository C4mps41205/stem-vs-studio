from __future__ import annotations

import json
import math
import struct
import subprocess
import threading
from pathlib import Path
from typing import Any, Iterator


WAVEFORM_VERSION = 1
WAVEFORM_ALGORITHM = "ffmpeg-mono-peak-v1"
WAVEFORM_NORMALIZATION = "global_peak"
MAX_PEAKS = 2048
PEAKS_PER_SECOND = 20
SAMPLE_RATE = 1000
MAX_WAVEFORM_BYTES = 32 * 1024
READ_CHUNK_BYTES = 64 * 1024


def _probe_duration(audio_path: Path, timeout_seconds: int) -> float:
    result = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(audio_path),
        ],
        check=True,
        capture_output=True,
        text=True,
        timeout=timeout_seconds,
    )
    try:
        duration = float(result.stdout.strip())
    except ValueError as exc:
        raise RuntimeError("Could not determine audio duration for waveform generation") from exc
    if not math.isfinite(duration) or duration <= 0:
        raise RuntimeError("Audio duration is invalid for waveform generation")
    return duration


def _iter_resampled_samples(audio_path: Path, timeout_seconds: int) -> Iterator[float]:
    process = subprocess.Popen(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(audio_path),
            "-map",
            "0:a:0",
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(SAMPLE_RATE),
            "-f",
            "f32le",
            "pipe:1",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    if process.stdout is None:
        process.kill()
        process.wait()
        raise RuntimeError("Could not read decoded audio for waveform generation")

    timed_out = threading.Event()

    def stop_after_timeout() -> None:
        timed_out.set()
        process.kill()

    watchdog = threading.Timer(timeout_seconds, stop_after_timeout)
    watchdog.daemon = True
    watchdog.start()
    try:
        while True:
            chunk = process.stdout.read(READ_CHUNK_BYTES)
            if not chunk:
                break
            if len(chunk) % 4:
                raise RuntimeError("Audio decoder returned incomplete waveform samples")
            for (sample,) in struct.iter_unpack("<f", chunk):
                yield sample
        return_code = process.wait()
        if timed_out.is_set():
            raise TimeoutError("Waveform generation exceeded the processing time limit")
        if return_code != 0:
            raise RuntimeError("Audio decoder failed during waveform generation")
    finally:
        watchdog.cancel()
        if process.poll() is None:
            process.kill()
            process.wait()
        process.stdout.close()


def generate_waveform_peaks(audio_path: Path, timeout_seconds: int) -> dict[str, Any]:
    duration_seconds = _probe_duration(audio_path, timeout_seconds)
    duration_ms = round(duration_seconds * 1000)
    if duration_ms < 1 or duration_ms > 2_147_483_647:
        raise RuntimeError("Audio duration is outside the supported range for waveform generation")
    expected_samples = duration_ms
    peak_count = min(MAX_PEAKS, max(1, math.ceil(duration_seconds * PEAKS_PER_SECOND)))
    peaks = [0.0] * peak_count
    sample_count = 0

    for sample_index, sample in enumerate(_iter_resampled_samples(audio_path, timeout_seconds)):
        if not math.isfinite(sample):
            raise RuntimeError("Audio decoder returned a non-finite waveform sample")
        bucket = min(peak_count - 1, sample_index * peak_count // expected_samples)
        peaks[bucket] = max(peaks[bucket], abs(sample))
        sample_count += 1

    if sample_count == 0:
        raise RuntimeError("Audio decoder returned no samples for waveform generation")

    maximum = max(peaks)
    normalized_peaks = [round(peak / maximum, 6) for peak in peaks] if maximum > 0 else peaks
    return {
        "version": WAVEFORM_VERSION,
        "algorithm": WAVEFORM_ALGORITHM,
        "durationMs": duration_ms,
        "normalization": WAVEFORM_NORMALIZATION,
        "peaks": normalized_peaks,
    }


def write_waveform_peaks(destination: Path, waveform: dict[str, Any]) -> int:
    encoded = json.dumps(waveform, separators=(",", ":"), sort_keys=True, allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_WAVEFORM_BYTES:
        raise RuntimeError("Generated waveform artifact exceeds the size limit")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(encoded)
    return len(encoded)


def waveform_object_key(audio_object_key: str) -> str:
    return f"{audio_object_key}.waveform-v{WAVEFORM_VERSION}.json"
