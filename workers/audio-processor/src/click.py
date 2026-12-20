from __future__ import annotations

from pathlib import Path
from typing import Any

SAMPLE_RATE = 48_000
BIT_DEPTH = 24
MAX_DURATION_MS = 900_000
MIN_BPM = 40.0
MAX_BPM = 240.0

# frequency for the accent beat, frequency for normal beats, decay seconds
TIMBRES: dict[str, tuple[float, float, float]] = {
    "click": (1200.0, 900.0, 0.012),
    "beep": (880.0, 660.0, 0.02),
    "wood": (2000.0, 1500.0, 0.008),
}


def _burst(frequency: float, amplitude: float, decay: float):
    import numpy as np

    length = int(SAMPLE_RATE * max(decay * 8, 0.02))
    time = np.arange(length) / SAMPLE_RATE
    envelope = np.exp(-time / decay)
    return (amplitude * np.sin(2 * np.pi * frequency * time) * envelope).astype(np.float32)


def _mix(buffer, start: int, burst) -> None:
    if start < 0 or start >= len(buffer):
        return
    end = min(len(buffer), start + len(burst))
    buffer[start:end] += burst[: end - start]


def synthesize_click(
    *,
    bpm: float,
    beats_per_bar: int,
    duration_ms: int,
    subdivision: int = 1,
    accent: bool = True,
    count_in_bars: int = 0,
    timbre: str = "click",
    beat_offset_ms: int = 0,
) -> dict[str, Any]:
    """Synthesizes a click track as float32 mono samples at 48 kHz.

    The returned buffer covers `count_in_ms + duration_ms` seconds: the count-in
    is prepended and the timeline clicks start after it. `durationMs` is the
    total buffer length and `timelineDurationMs` the requested timeline part;
    `countInMs` lets the caller align. Count-in clicks always accent the first
    beat of each bar (a count-in cue), independent of the `accent` setting.
    No sampled assets are involved.
    """
    import numpy as np

    if not MIN_BPM <= bpm <= MAX_BPM:
        raise ValueError(f"bpm must be between {MIN_BPM} and {MAX_BPM}")
    if beats_per_bar < 1 or beats_per_bar > 16:
        raise ValueError("beats_per_bar must be between 1 and 16")
    if subdivision not in (1, 2, 4):
        raise ValueError("subdivision must be 1, 2 or 4")
    if count_in_bars < 0 or count_in_bars > 4:
        raise ValueError("count_in_bars must be between 0 and 4")
    if timbre not in TIMBRES:
        raise ValueError(f"timbre must be one of: {', '.join(sorted(TIMBRES))}")
    if duration_ms < 0 or duration_ms > MAX_DURATION_MS:
        raise ValueError(f"duration_ms must be between 0 and {MAX_DURATION_MS}")
    if beat_offset_ms < -60_000 or beat_offset_ms > 60_000:
        raise ValueError("beat_offset_ms must be between -60000 and 60000")

    beat_interval = 60.0 / bpm
    count_in_beats = count_in_bars * beats_per_bar
    count_in_ms = int(round(count_in_beats * beat_interval * 1000))
    total_ms = count_in_ms + duration_ms
    total_samples = int(round(SAMPLE_RATE * total_ms / 1000))
    buffer = np.zeros(total_samples, dtype=np.float32)

    accent_frequency, normal_frequency, decay = TIMBRES[timbre]
    accent_burst = _burst(accent_frequency, 0.9, decay)
    normal_burst = _burst(normal_frequency, 0.5, decay)
    subdivision_burst = _burst(normal_frequency * 1.2, 0.25, decay * 0.6)

    for beat in range(count_in_beats):
        start = int(round(SAMPLE_RATE * beat * beat_interval))
        _mix(buffer, start, accent_burst if beat % beats_per_bar == 0 else normal_burst)

    count_in_samples = int(round(SAMPLE_RATE * count_in_ms / 1000))
    duration_seconds = duration_ms / 1000
    beat_index = 0
    rendered_beats = 0
    while True:
        position = beat_offset_ms / 1000 + beat_index * beat_interval
        if position >= duration_seconds:
            break
        if position >= 0:
            rendered_beats += 1
            start = count_in_samples + int(round(SAMPLE_RATE * position))
            is_bar_start = accent and beat_index % beats_per_bar == 0
            _mix(buffer, start, accent_burst if is_bar_start else normal_burst)
            for sub in range(1, subdivision):
                sub_position = position + sub * (beat_interval / subdivision)
                if sub_position >= duration_seconds:
                    break
                _mix(
                    buffer,
                    count_in_samples + int(round(SAMPLE_RATE * sub_position)),
                    subdivision_burst,
                )
        beat_index += 1

    np.clip(buffer, -0.999, 0.999, out=buffer)
    return {
        "samples": buffer,
        "sampleRate": SAMPLE_RATE,
        "bitDepth": BIT_DEPTH,
        "durationMs": total_ms,
        "timelineDurationMs": duration_ms,
        "countInMs": count_in_ms,
        "beatCount": rendered_beats,
    }


def write_click_wav(path: Path, **settings: Any) -> dict[str, Any]:
    """Renders the click to a 48 kHz / 24-bit PCM WAV file and returns its metadata."""
    import soundfile as sf

    result = synthesize_click(**settings)
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), result["samples"], SAMPLE_RATE, subtype="PCM_24")
    metadata = {key: value for key, value in result.items() if key != "samples"}
    metadata["sizeBytes"] = path.stat().st_size
    return metadata
