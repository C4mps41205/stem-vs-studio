from __future__ import annotations

import json
import unittest

import numpy as np

from src.chords import (
    decode_probabilities,
    estimate_tuning,
    hydrate_plan,
    parse_chords_payload,
)
from src.errors import JobProcessingError


class ChordAnalysisTests(unittest.TestCase):
    def test_estimates_tuning_from_a_440hz_tone(self) -> None:
        sample_rate = 22050
        t = np.arange(sample_rate, dtype=np.float32) / sample_rate
        tuning, bin_index = estimate_tuning(0.2 * np.sin(2 * np.pi * 440 * t))
        self.assertLess(abs(tuning), 0.06)
        self.assertGreaterEqual(bin_index, 40)
        self.assertLessEqual(bin_index, 60)

    def test_hydrates_sparse_plan_arrays_from_binary(self) -> None:
        arrays = {
            "indices": np.array([0], dtype=np.uint16),
            "indptr": np.array([0, 1], dtype=np.uint32),
            "real": np.array([1.0], dtype=np.float32),
            "imag": np.array([0.0], dtype=np.float32),
            "denominator": np.array([2.0], dtype=np.float64),
        }
        dtypes = {
            "indices": "<u2",
            "indptr": "<u4",
            "real": "<f4",
            "imag": "<f4",
            "denominator": "<f8",
        }
        raw = b""
        specs = {}
        for name, array in arrays.items():
            specs[name] = {"dtype": dtypes[name], "offset": len(raw), "length": len(array)}
            raw += array.tobytes()
        metadata = {"branches": [{"n_fft": 4, **specs}]}

        plan = hydrate_plan(metadata, raw)

        branch = plan["branches"][0]
        self.assertEqual(branch["n_fft"], 4)
        self.assertEqual(branch["indices"].tolist(), [0])
        self.assertEqual(branch["indptr"].tolist(), [0, 1])
        self.assertEqual(branch["real"].tolist(), [1.0])
        self.assertEqual(branch["denominator"].tolist(), [2.0])

    def test_decodes_probabilities_into_timed_segments(self) -> None:
        triad = np.full((2, 73), 1e-20, dtype=np.float32)
        triad[0, 0] = 1.0
        triad[1, 1] = 1.0
        bass = np.ones((2, 13), dtype=np.float32)
        bass[:, 0] = 1e-20
        bass[:, 1] = 1.0
        probabilities = [
            triad,
            bass,
            np.ones((2, 4), dtype=np.float32),
            np.ones((2, 4), dtype=np.float32),
            np.ones((2, 3), dtype=np.float32),
            np.ones((2, 3), dtype=np.float32),
        ]
        template = [
            {"array": [0, -1, -1, -1, -1, -1], "name": "N"},
            {"array": [1, 0, 0, 0, 0, 0], "name": "C:maj"},
        ]

        chords = decode_probabilities(probabilities, template)

        self.assertEqual([chord["label"] for chord in chords], ["N", "C:maj"])
        self.assertEqual([(chord["startMs"], chord["endMs"]) for chord in chords], [(0, 23), (23, 46)])
        self.assertGreater(chords[1]["confidence"], 0.9)

    def test_parses_chord_payload(self) -> None:
        payload = {
            "jobId": "00000000-0000-0000-0000-000000000001",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "users/source.wav",
        }
        self.assertEqual(parse_chords_payload(json.dumps(payload)), payload)
        with self.assertRaises(JobProcessingError):
            parse_chords_payload("{}")
        with self.assertRaises(JobProcessingError):
            parse_chords_payload(json.dumps({**payload, "jobId": "nope"}))


if __name__ == "__main__":
    unittest.main()
