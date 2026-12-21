from __future__ import annotations

import json
import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .separation_models import SeparationModel


STEM_KIND_ORDER: dict[str, int] = {
    "vocals": 0,
    "drums": 1,
    "bass": 2,
    "guitar": 3,
    "piano": 4,
    "other": 5,
}

STEM_DISPLAY_NAMES: dict[str, str] = {
    "vocals": "Vocals",
    "drums": "Drums",
    "bass": "Bass",
    "guitar": "Guitar",
    "piano": "Piano",
    "other": "Other",
    "accompaniment": "Accompaniment",
}

# Engine-specific file names that map to a canonical stem kind.
STEM_ALIASES: dict[str, str] = {
    "accompaniment": "other",
}


@dataclass(frozen=True)
class StemOutput:
    stem_kind: str
    display_name: str
    file_path: Path


AUDIO_SEPARATOR_MODEL_DIR = Path(
    os.environ.get("AUDIO_SEPARATOR_MODEL_DIR", "/tmp/audio-separator-models")
)

STEM_SAMPLE_RATE = 44100
STEM_CHANNELS = 2
# Float stems can peak above 1.0; the limiter prevents hard clipping when
# converting to 16-bit PCM.
STEM_LIMITER_FILTER = "alimiter=limit=0.95"


def _log(event: str, **fields: object) -> None:
    print(
        json.dumps(
            {"service": "audio-processor", "event": event, **fields},
            separators=(",", ":"),
        ),
        flush=True,
    )


def convert_stem_to_pcm16(source: Path, destination: Path, *, timeout_seconds: int) -> Path:
    """Convert a float WAV stem to 16-bit PCM, limiting peaks to avoid clipping."""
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


def _run_engine_command(
    *,
    cmd: list[str],
    event_prefix: str,
    engine_label: str,
    job_id: str,
    model: SeparationModel,
    timeout_seconds: int,
) -> None:
    _log(
        f"{event_prefix}_started",
        jobId=job_id,
        model=model.id,
        engineModel=model.engine_model,
        timeoutSeconds=timeout_seconds,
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
        _log(
            f"{event_prefix}_failed",
            jobId=job_id,
            model=model.id,
            engineModel=model.engine_model,
            error="processing_timeout",
        )
        raise RuntimeError(
            f"{engine_label} exceeded the {timeout_seconds}-second processing limit"
        ) from exc

    if completed.returncode != 0:
        stderr = (completed.stderr or "").strip()
        stdout = (completed.stdout or "").strip()
        detail = stderr or stdout or f"{event_prefix} exited with code {completed.returncode}"
        _log(
            f"{event_prefix}_failed",
            jobId=job_id,
            model=model.id,
            engineModel=model.engine_model,
            returnCode=completed.returncode,
            error=detail[-1000:],
        )
        raise RuntimeError(detail[-4000:])


def _normalize_stem_kind(raw_name: str) -> str:
    normalized = raw_name.strip().lower()
    return STEM_ALIASES.get(normalized, normalized)


def _display_name(stem_kind: str, raw_name: str) -> str:
    if raw_name.strip().lower() in STEM_DISPLAY_NAMES:
        return STEM_DISPLAY_NAMES[raw_name.strip().lower()]
    return STEM_DISPLAY_NAMES.get(stem_kind, stem_kind.replace("_", " ").title())


def _collect_stems(
    *, stem_dir: Path, model: SeparationModel, engine_label: str
) -> list[StemOutput]:
    wav_paths = sorted(stem_dir.glob("*.wav")) if stem_dir.exists() else []
    if not wav_paths:
        raise RuntimeError(f"{engine_label} completed but no stem files were produced")

    outputs: list[StemOutput] = []
    seen_kinds: set[str] = set()
    for wav_path in wav_paths:
        if not wav_path.is_file() or wav_path.stat().st_size == 0:
            raise RuntimeError(f"{engine_label} produced an empty stem file: {wav_path.name}")
        raw_name = wav_path.stem
        stem_kind = _normalize_stem_kind(raw_name)
        if stem_kind not in STEM_KIND_ORDER:
            raise RuntimeError(f"{engine_label} produced an unsupported stem: {raw_name}")
        if stem_kind in seen_kinds:
            raise RuntimeError(f"{engine_label} produced duplicate stem kind: {stem_kind}")
        seen_kinds.add(stem_kind)
        outputs.append(
            StemOutput(
                stem_kind=stem_kind,
                display_name=_display_name(stem_kind, raw_name),
                file_path=wav_path,
            )
        )

    expected = set(model.stems)
    if seen_kinds != expected:
        raise RuntimeError(
            f"{engine_label} produced unexpected stems for {model.id}: {sorted(seen_kinds)}"
        )

    # Deterministic order: known kinds first by configured order, then others.
    outputs.sort(key=lambda stem: (STEM_KIND_ORDER[stem.stem_kind], stem.display_name.lower()))
    return outputs


def _log_completed(
    *, event_prefix: str, job_id: str, model: SeparationModel, outputs: list[StemOutput]
) -> None:
    _log(
        f"{event_prefix}_completed",
        jobId=job_id,
        model=model.id,
        engineModel=model.engine_model,
        stems=[
            {"stemKind": stem.stem_kind, "sizeBytes": stem.file_path.stat().st_size}
            for stem in outputs
        ],
    )


def run_spleeter(
    *, job_id: str, input_path: Path, output_dir: Path, model: SeparationModel, timeout_seconds: int
) -> list[StemOutput]:
    output_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        sys.executable,
        "-m",
        "spleeter",
        "separate",
        "-p",
        model.engine_model,
        "-o",
        str(output_dir),
        str(input_path),
    ]
    _run_engine_command(
        cmd=cmd,
        event_prefix="spleeter",
        engine_label="Spleeter",
        job_id=job_id,
        model=model,
        timeout_seconds=timeout_seconds,
    )

    # Spleeter writes to <output_dir>/<input_stem>/*.wav
    stem_dir = output_dir / input_path.stem
    if not stem_dir.exists():
        # Fallback: search for wavs under output_dir
        candidates = list(output_dir.rglob("*.wav"))
        if not candidates:
            raise RuntimeError("Spleeter completed but no stem files were produced")
        stem_dir = candidates[0].parent

    outputs = _collect_stems(stem_dir=stem_dir, model=model, engine_label="Spleeter")
    _log_completed(event_prefix="spleeter", job_id=job_id, model=model, outputs=outputs)
    return outputs


def run_demucs(
    *, job_id: str, input_path: Path, output_dir: Path, model: SeparationModel, timeout_seconds: int
) -> list[StemOutput]:
    output_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        sys.executable,
        "-m",
        "demucs.separate",
        "-n",
        model.engine_model,
        "-d",
        "cpu",
        "--out",
        str(output_dir),
        str(input_path),
    ]
    _run_engine_command(
        cmd=cmd,
        event_prefix="demucs",
        engine_label="Demucs",
        job_id=job_id,
        model=model,
        timeout_seconds=timeout_seconds,
    )

    # Demucs writes to <output_dir>/<model>/<input_stem>/*.wav
    stem_dir = output_dir / model.engine_model / input_path.stem
    outputs = _collect_stems(stem_dir=stem_dir, model=model, engine_label="Demucs")
    _log_completed(event_prefix="demucs", job_id=job_id, model=model, outputs=outputs)
    return outputs


def run_audio_separator(
    *, job_id: str, input_path: Path, output_dir: Path, model: SeparationModel, timeout_seconds: int
) -> list[StemOutput]:
    if set(model.stems) != {"vocals", "other"}:
        raise ValueError(f"audio-separator models must produce vocals and other: {model.id}")

    primary_stem = model.primary_stem
    if primary_stem is None or primary_stem not in {"vocals", "other"}:
        raise ValueError(f"audio-separator model requires a valid primary_stem: {model.id}")

    output_dir.mkdir(parents=True, exist_ok=True)
    AUDIO_SEPARATOR_MODEL_DIR.mkdir(parents=True, exist_ok=True)
    secondary_stem = "other" if primary_stem == "vocals" else "vocals"

    # audio_separator.utils.cli has no __main__ entry point, so invoke main().
    cmd = [
        sys.executable,
        "-c",
        "from audio_separator.utils.cli import main; main()",
        "-m",
        model.engine_model,
        "--output_dir",
        str(output_dir),
        "--model_file_dir",
        str(AUDIO_SEPARATOR_MODEL_DIR),
        "--output_format",
        "WAV",
        "--primary_output_name",
        primary_stem,
        "--secondary_output_name",
        secondary_stem,
        str(input_path),
    ]
    _run_engine_command(
        cmd=cmd,
        event_prefix="audio_separator",
        engine_label="Audio Separator",
        job_id=job_id,
        model=model,
        timeout_seconds=timeout_seconds,
    )

    outputs = _collect_stems(stem_dir=output_dir, model=model, engine_label="Audio Separator")
    _log_completed(event_prefix="audio_separator", job_id=job_id, model=model, outputs=outputs)
    return outputs


SeparationRunner = Callable[..., list[StemOutput]]


def _engine_runners() -> dict[str, SeparationRunner]:
    # Maps a separation engine to its runner. Add new engines here and in
    # ``separation_models.py``; the job pipeline stays unchanged.
    return {
        "spleeter": run_spleeter,
        "demucs": run_demucs,
        "audio-separator": run_audio_separator,
    }


def run_separation(
    *, job_id: str, input_path: Path, output_dir: Path, model: SeparationModel, timeout_seconds: int
) -> list[StemOutput]:
    runner = _engine_runners().get(model.engine)
    if runner is None:
        raise ValueError(f"Unsupported separation engine: {model.engine}")
    return runner(
        job_id=job_id,
        input_path=input_path,
        output_dir=output_dir,
        model=model,
        timeout_seconds=timeout_seconds,
    )
