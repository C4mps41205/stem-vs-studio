from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from src.errors import JobProcessingError
from src.tempo import (
    analyze_tempo,
    build_tempo_map,
    estimate_meter,
    parse_tempo_payload,
)

SAMPLE_RATE = 22050


def write_click_track(path: Path, *, bpm: float, seconds: float, meter: int = 4) -> None:
    import numpy as np
    import soundfile as sf

    beat_interval = 60.0 / bpm
    total = int(seconds * SAMPLE_RATE)
    samples = np.zeros(total, dtype=np.float32)
    click_length = int(0.02 * SAMPLE_RATE)
    time = np.arange(click_length) / SAMPLE_RATE
    burst = (0.6 * np.sin(2 * np.pi * 1000 * time) * np.exp(-40 * time)).astype(np.float32)
    beat = 0
    while beat * beat_interval < seconds:
        start = int(beat * beat_interval * SAMPLE_RATE)
        end = min(total, start + click_length)
        amplitude = 1.0 if beat % meter == 0 else 0.6
        samples[start:end] += amplitude * burst[: end - start]
        beat += 1
    sf.write(str(path), samples, SAMPLE_RATE)


class TempoAnalysisTests(unittest.TestCase):
    def test_detects_bpm_meter_and_tempo_map_from_a_click_track(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "click.wav"
            write_click_track(path, bpm=120, seconds=12)

            result = analyze_tempo(path)

        self.assertAlmostEqual(result["bpm"], 120.0, delta=3.0)
        self.assertEqual(result["timeSignatureNum"], 4)
        self.assertEqual(result["timeSignatureDen"], 4)
        self.assertGreaterEqual(result["beatCount"], 16)
        self.assertAlmostEqual(result["durationMs"], 12000, delta=200)
        self.assertTrue(0.0 <= result["confidence"] <= 1.0)
        self.assertGreaterEqual(len(result["tempoMap"]), 1)
        self.assertAlmostEqual(result["tempoMap"][0]["bpm"], 120.0, delta=3.0)
        self.assertGreaterEqual(result["tempoMap"][0]["positionMs"], 0)
        self.assertLessEqual(result["tempoMap"][0]["positionMs"], result["durationMs"])

    def test_rejects_audio_that_is_too_short(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "short.wav"
            write_click_track(path, bpm=120, seconds=1)

            with self.assertRaises(JobProcessingError) as error:
                analyze_tempo(path)

        self.assertEqual(error.exception.code, "invalid_audio")

    def test_rejects_undecodable_audio(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "broken.wav"
            path.write_bytes(b"not audio")

            with self.assertRaises(JobProcessingError) as error:
                analyze_tempo(path)

        self.assertEqual(error.exception.code, "invalid_audio")


class MeterEstimationTests(unittest.TestCase):
    def _strengths(self, meter: int, beats: int = 48) -> list[float]:
        return [1.0 if index % meter == 0 else 0.2 for index in range(beats)]

    def test_detects_three_and_four(self) -> None:
        self.assertEqual(estimate_meter(self._strengths(3))[0], 3)
        self.assertEqual(estimate_meter(self._strengths(4))[0], 4)

    def test_defaults_to_four_without_evidence(self) -> None:
        self.assertEqual(estimate_meter([0.5] * 48)[0], 4)
        self.assertEqual(estimate_meter([])[0], 4)


class TempoMapTests(unittest.TestCase):
    def test_emits_one_entry_for_a_steady_tempo(self) -> None:
        beat_times = [index * 0.5 for index in range(33)]
        entries = build_tempo_map(beat_times, 4, (4, 4))
        self.assertEqual(len(entries), 1)
        self.assertAlmostEqual(entries[0]["bpm"], 120.0, delta=0.01)

    def test_emits_a_new_entry_when_the_tempo_changes(self) -> None:
        beat_times = []
        time = 0.0
        for index in range(40):
            beat_times.append(time)
            time += 0.5 if index < 20 else 0.4
        entries = build_tempo_map(beat_times, 4, (4, 4))
        self.assertGreaterEqual(len(entries), 2)
        self.assertNotEqual(entries[0]["bpm"], entries[1]["bpm"])

    def test_returns_empty_without_beats(self) -> None:
        self.assertEqual(build_tempo_map([], 4, (4, 4)), [])


class TempoPayloadTests(unittest.TestCase):
    def test_parses_a_valid_payload(self) -> None:
        payload = parse_tempo_payload(
            '{"jobId":"00000000-0000-0000-0000-000000000001",'
            '"projectId":"00000000-0000-0000-0000-000000000002",'
            '"userId":"00000000-0000-0000-0000-000000000003",'
            '"sourceObjectKey":"users/u/source.wav"}'
        )
        self.assertEqual(payload["sourceObjectKey"], "users/u/source.wav")

    def test_rejects_missing_fields_and_bad_json(self) -> None:
        with self.assertRaises(JobProcessingError):
            parse_tempo_payload("{")
        with self.assertRaises(JobProcessingError):
            parse_tempo_payload("{}")
        with self.assertRaises(JobProcessingError):
            parse_tempo_payload(
                '{"jobId":"nope","projectId":"00000000-0000-0000-0000-000000000002",'
                '"userId":"00000000-0000-0000-0000-000000000003","sourceObjectKey":"x"}'
            )


if __name__ == "__main__":
    unittest.main()
