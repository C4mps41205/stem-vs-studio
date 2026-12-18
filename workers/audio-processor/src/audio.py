from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path


STEM_KIND_ORDER: dict[str, int] = {
    "vocals": 0,
    "drums": 1,
    "bass": 2,
    "piano": 3,
    "other": 4,
}

STEM_DISPLAY_NAMES: dict[str, str] = {
    "vocals": "Vocals",
    "drums": "Drums",
    "bass": "Bass",
    "piano": "Piano",
    "other": "Other",
    "accompaniment": "Accompaniment",
}


@dataclass(frozen=True)
class StemOutput:
    stem_kind: str
    display_name: str
    file_path: Path


STEM_SAMPLE_RATE = 44100
STEM_CHANNELS = 2
# Spleeter's float output can peak above 1.0; the limiter prevents hard clipping
# when converting to 16-bit PCM.
STEM_LIMITER_FILTER = "alimiter=limit=0.95"


def convert_stem_to_pcm16(source: Path, destination: Path, *, timeout_seconds: int) -> Path:
    """Convert a Spleeter float WAV stem to a 16-bit PCM WAV, limited to avoid clipping."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(source),
        "-af",
        STEM_LIMITER_FILTER,
        "-ar",
        str(STEM_SAMPLE_RATE),
        "-ac",
        str(STEM_CHANNELS),
        "-c:a",
        "pcm_s16le",
        str(destination),
    ]
    try:
        completed = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout_seconds,
        )
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError(
            f"Stem conversion exceeded the {timeout_seconds}-second processing limit"
        ) from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        raise RuntimeError(f"ffmpeg failed to convert {source.name}: {detail[-1000:]}")
    if not destination.exists() or destination.stat().st_size == 0:
        raise RuntimeError(f"ffmpeg produced an empty stem file: {destination.name}")
    return destination


def model_name(model: str) -> str:
    allowed = {"2stems", "4stems", "5stems"}
    if model not in allowed:
        raise ValueError(f"Unsupported model: {model}")
    return f"spleeter:{model}"


def run_spleeter(
    *, job_id: str, input_path: Path, output_dir: Path, model: str, timeout_seconds: int
) -> list[StemOutput]:
    output_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        sys.executable,
        "-m",
        "spleeter",
        "separate",
        "-p",
        model_name(model),
        "-o",
        str(output_dir),
        str(input_path),
    ]
    print(
        json.dumps(
            {
                "service": "audio-processor",
                "event": "spleeter_started",
                "jobId": job_id,
                "model": model,
                "timeoutSeconds": timeout_seconds,
            },
            separators=(",", ":"),
        ),
        flush=True,
    )
    try:
        completed = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout_seconds,
        )
    except subprocess.TimeoutExpired as exc:
        print(
            json.dumps(
                {
                    "service": "audio-processor",
                    "event": "spleeter_failed",
                    "jobId": job_id,
                    "model": model,
                    "error": "processing_timeout",
                },
                separators=(",", ":"),
            ),
            flush=True,
        )
        raise RuntimeError(f"Spleeter exceeded the {timeout_seconds}-second processing limit") from exc
    if completed.returncode != 0:
        stderr = (completed.stderr or "").strip()
        stdout = (completed.stdout or "").strip()
        detail = stderr or stdout or f"spleeter exited with code {completed.returncode}"
        print(
            json.dumps(
                {
                    "service": "audio-processor",
                    "event": "spleeter_failed",
                    "jobId": job_id,
                    "model": model,
                    "returnCode": completed.returncode,
                    "error": detail[-1000:],
                },
                separators=(",", ":"),
            ),
            flush=True,
        )
        raise RuntimeError(detail[-4000:])

    # Spleeter writes to <output_dir>/<input_stem>/*.wav
    stem_dir = output_dir / input_path.stem
    if not stem_dir.exists():
        # Fallback: search for wavs under output_dir
        candidates = list(output_dir.rglob("*.wav"))
        if not candidates:
            raise RuntimeError("Spleeter completed but no stem files were produced")
        stem_dir = candidates[0].parent

    outputs: list[StemOutput] = []
    for wav_path in sorted(stem_dir.glob("*.wav")):
        if not wav_path.is_file() or wav_path.stat().st_size == 0:
            raise RuntimeError(f"Spleeter produced an empty stem file: {wav_path.name}")
        raw_name = wav_path.stem.lower()
        if raw_name == "accompaniment":
            stem_kind = "other"
            display_name = STEM_DISPLAY_NAMES["accompaniment"]
        elif raw_name in STEM_KIND_ORDER:
            stem_kind = raw_name
            display_name = STEM_DISPLAY_NAMES[raw_name]
        else:
            stem_kind = "other"
            display_name = raw_name.replace("_", " ").title()

        outputs.append(StemOutput(stem_kind=stem_kind, display_name=display_name, file_path=wav_path))

    if not outputs:
        raise RuntimeError("Spleeter produced no WAV stem files")

    expected = {
        "2stems": {"vocals", "other"},
        "4stems": {"vocals", "drums", "bass", "other"},
        "5stems": {"vocals", "drums", "bass", "piano", "other"},
    }[model]
    actual = {stem.stem_kind for stem in outputs}
    if actual != expected:
        raise RuntimeError(f"Spleeter produced unexpected stems: {sorted(actual)}")

    # Deterministic order: known kinds first by configured order, then others.
    outputs.sort(key=lambda s: (STEM_KIND_ORDER.get(s.stem_kind, 99), s.display_name.lower()))
    print(
        json.dumps(
            {
                "service": "audio-processor",
                "event": "spleeter_completed",
                "jobId": job_id,
                "model": model,
                "stems": [
                    {"stemKind": stem.stem_kind, "sizeBytes": stem.file_path.stat().st_size}
                    for stem in outputs
                ],
            },
            separators=(",", ":"),
        ),
        flush=True,
    )
    return outputs