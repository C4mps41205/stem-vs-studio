from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src.waveform import (
    MAX_PEAKS,
    generate_waveform_peaks,
    waveform_object_key,
    write_waveform_peaks,
)


class WaveformTests(unittest.TestCase):
    def test_waveform_peaks_are_bucketed_and_normalized_deterministically(self) -> None:
        samples = [0.0] * 1000
        samples[0] = -0.5
        samples[50] = 0.25
        samples[999] = 1.0
        with patch("src.waveform._probe_duration", return_value=1.0), patch(
            "src.waveform._iter_resampled_samples", return_value=iter(samples)
        ):
            waveform = generate_waveform_peaks(Path("source.wav"), timeout_seconds=10)

        self.assertEqual(waveform["durationMs"], 1000)
        self.assertEqual(len(waveform["peaks"]), 20)
        self.assertEqual(waveform["peaks"][0], 0.5)
        self.assertEqual(waveform["peaks"][1], 0.25)
        self.assertEqual(waveform["peaks"][-1], 1.0)
        self.assertTrue(all(0 <= peak <= 1 for peak in waveform["peaks"]))

    def test_waveform_peak_count_is_bounded_and_object_key_is_versioned(self) -> None:
        with patch("src.waveform._probe_duration", return_value=600.0), patch(
            "src.waveform._iter_resampled_samples", return_value=iter([0.25, 0.5])
        ):
            waveform = generate_waveform_peaks(Path("source.wav"), timeout_seconds=10)

        self.assertEqual(len(waveform["peaks"]), MAX_PEAKS)
        self.assertEqual(waveform_object_key("users/u/uploads/source.wav"), "users/u/uploads/source.wav.waveform-v1.json")

    def test_waveform_rejects_non_finite_samples_and_oversized_artifacts(self) -> None:
        with patch("src.waveform._probe_duration", return_value=1.0), patch(
            "src.waveform._iter_resampled_samples", return_value=iter([float("nan")])
        ):
            with self.assertRaisesRegex(RuntimeError, "non-finite"):
                generate_waveform_peaks(Path("source.wav"), timeout_seconds=10)

        with tempfile.TemporaryDirectory() as temp_dir:
            with self.assertRaisesRegex(RuntimeError, "size limit"):
                write_waveform_peaks(
                    Path(temp_dir) / "oversized.json",
                    {"peaks": ["0" * (40 * 1024)]},
                )

    def test_waveform_rejects_durations_that_do_not_fit_file_metadata(self) -> None:
        with patch("src.waveform._probe_duration", return_value=2_147_483.648):
            with self.assertRaisesRegex(RuntimeError, "supported range"):
                generate_waveform_peaks(Path("source.wav"), timeout_seconds=10)


if __name__ == "__main__":
    unittest.main()
