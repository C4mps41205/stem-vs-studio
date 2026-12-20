from __future__ import annotations

import hashlib
import tempfile
import unittest
from pathlib import Path

from src.click import SAMPLE_RATE, synthesize_click, write_click_wav


def peak(samples, seconds: float, window: float = 0.04) -> float:
    start = int(seconds * SAMPLE_RATE)
    chunk = samples[start : start + int(window * SAMPLE_RATE)]
    return max((abs(value) for value in chunk), default=0.0)


class ClickSynthesisTests(unittest.TestCase):
    def test_renders_the_expected_duration_at_48k(self) -> None:
        result = synthesize_click(bpm=120, beats_per_bar=4, duration_ms=4000)
        self.assertEqual(result["sampleRate"], 48000)
        self.assertEqual(result["bitDepth"], 24)
        self.assertEqual(result["durationMs"], 4000)
        self.assertEqual(result["countInMs"], 0)
        self.assertEqual(len(result["samples"]), 48000 * 4)

    def test_accents_bar_starts_over_regular_beats(self) -> None:
        samples = synthesize_click(bpm=120, beats_per_bar=4, duration_ms=3000)["samples"]
        self.assertGreater(peak(samples, 0.0), peak(samples, 0.5))
        self.assertGreater(peak(samples, 2.0), peak(samples, 2.5))

    def test_can_disable_the_accent(self) -> None:
        accented = synthesize_click(bpm=120, beats_per_bar=4, duration_ms=3000)["samples"]
        plain = synthesize_click(
            bpm=120, beats_per_bar=4, duration_ms=3000, accent=False
        )["samples"]
        self.assertGreater(peak(accented, 0.0), peak(plain, 0.0) + 0.2)
        self.assertAlmostEqual(peak(plain, 0.0), peak(plain, 0.5), delta=0.05)

    def test_adds_subdivision_clicks(self) -> None:
        without = synthesize_click(bpm=120, beats_per_bar=4, duration_ms=2000)["samples"]
        with_sub = synthesize_click(
            bpm=120, beats_per_bar=4, duration_ms=2000, subdivision=2
        )["samples"]
        self.assertLess(peak(without, 0.25), 1e-3)
        self.assertGreater(peak(with_sub, 0.25), 0.05)

    def test_count_in_is_prepended(self) -> None:
        result = synthesize_click(
            bpm=120, beats_per_bar=4, duration_ms=4000, count_in_bars=1
        )
        self.assertEqual(result["countInMs"], 2000)
        self.assertEqual(result["durationMs"], 6000)
        self.assertGreater(peak(result["samples"], 0.0), 0.1)
        self.assertGreater(peak(result["samples"], 2.0), 0.1)
        # The count-in click of the first timeline beat lands right after 2 s.
        self.assertGreater(peak(result["samples"], 2.5), 0.1)

    def test_leaves_silence_after_the_last_beat(self) -> None:
        samples = synthesize_click(bpm=120, beats_per_bar=4, duration_ms=4000)["samples"]
        # Last beat at 3.5 s; its burst is shorter than 0.2 s.
        self.assertLess(peak(samples, 3.75, window=0.2), 1e-3)

    def test_respects_a_beat_offset(self) -> None:
        samples = synthesize_click(
            bpm=120, beats_per_bar=4, duration_ms=3000, beat_offset_ms=500
        )["samples"]
        self.assertLess(peak(samples, 0.0), 1e-3)
        self.assertGreater(peak(samples, 0.5), 0.1)

    def test_keeps_the_bar_grid_with_a_negative_offset(self) -> None:
        result = synthesize_click(
            bpm=120, beats_per_bar=4, duration_ms=3000, beat_offset_ms=-500
        )
        samples = result["samples"]
        # Beats at 0, 0.5, 1.0 (normal) and 1.5 (accent, bar 2).
        self.assertGreater(peak(samples, 0.0), 0.1)
        self.assertGreater(peak(samples, 1.5), peak(samples, 1.0))
        self.assertEqual(result["beatCount"], 6)

    def test_rejects_invalid_settings(self) -> None:
        with self.assertRaises(ValueError):
            synthesize_click(bpm=10, beats_per_bar=4, duration_ms=1000)
        with self.assertRaises(ValueError):
            synthesize_click(bpm=120, beats_per_bar=0, duration_ms=1000)
        with self.assertRaises(ValueError):
            synthesize_click(bpm=120, beats_per_bar=4, duration_ms=1000, subdivision=3)
        with self.assertRaises(ValueError):
            synthesize_click(bpm=120, beats_per_bar=4, duration_ms=1000, timbre="gong")
        with self.assertRaises(ValueError):
            synthesize_click(bpm=120, beats_per_bar=4, duration_ms=1000, count_in_bars=5)
        with self.assertRaises(ValueError):
            synthesize_click(bpm=120, beats_per_bar=4, duration_ms=10**9)

    def test_writes_a_deterministic_24_bit_wav(self) -> None:
        import soundfile as sf

        with tempfile.TemporaryDirectory() as tmp:
            first = Path(tmp) / "first.wav"
            second = Path(tmp) / "second.wav"
            metadata = write_click_wav(first, bpm=120, beats_per_bar=4, duration_ms=2000)
            write_click_wav(second, bpm=120, beats_per_bar=4, duration_ms=2000)

            info = sf.info(str(first))
            self.assertEqual(info.samplerate, 48000)
            self.assertEqual(info.subtype, "PCM_24")
            self.assertEqual(info.channels, 1)
            self.assertAlmostEqual(info.duration, 2.0, delta=0.01)
            # 24-bit mono PCM: 3 bytes per sample plus the canonical 44-byte header.
            expected_bytes = int(round(SAMPLE_RATE * 2.0)) * 3 + 44
            self.assertEqual(first.stat().st_size, expected_bytes)
            self.assertEqual(metadata["sizeBytes"], expected_bytes)
            self.assertEqual(
                hashlib.sha256(first.read_bytes()).hexdigest(),
                hashlib.sha256(second.read_bytes()).hexdigest(),
            )


if __name__ == "__main__":
    unittest.main()
