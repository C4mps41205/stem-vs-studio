from __future__ import annotations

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


def model_name(model: str) -> str:
    allowed = {"2stems", "4stems", "5stems"}
    if model not in allowed:
        raise ValueError(f"Unsupported model: {model}")
    return f"spleeter:{model}"


def run_spleeter(*, input_path: Path, output_dir: Path, model: str) -> list[StemOutput]:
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
    completed = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if completed.returncode != 0:
        stderr = (completed.stderr or "").strip()
        stdout = (completed.stdout or "").strip()
        detail = stderr or stdout or f"spleeter exited with code {completed.returncode}"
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
        raw_name = wav_path.stem.lower()
        if raw_name == "accompaniment":
            stem_kind = "other"
            display_name = STEM_DISPLAY_NAMES["accompaniment"]
        elif raw_name in STEM_KIND_ORDER:
            stem_kind = raw_name
            display_name = STEM_DISPLAY_NAMES[raw_name]
        else:
            # Unknown stem label; keep file but map to 'other' with title-cased name.
            stem_kind = "other"
            display_name = raw_name.replace("_", " ").title()

        outputs.append(StemOutput(stem_kind=stem_kind, display_name=display_name, file_path=wav_path))

    if not outputs:
        raise RuntimeError("Spleeter produced no WAV stem files")

    # Deterministic order: known kinds first by configured order, then others.
    outputs.sort(key=lambda s: (STEM_KIND_ORDER.get(s.stem_kind, 99), s.display_name.lower()))
    return outputs
