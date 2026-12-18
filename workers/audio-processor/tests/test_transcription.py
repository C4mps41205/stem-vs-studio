from __future__ import annotations

import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from src.transcription import transcribe_audio


class FakeModel:
    def __init__(self, segments, language="en"):
        self.segments = segments
        self.language = language
        self.calls = []

    def transcribe(self, audio_path, **kwargs):
        self.calls.append((audio_path, kwargs))
        return iter(self.segments), SimpleNamespace(language=self.language)


def segment(start: float, end: float, text: str):
    return SimpleNamespace(start=start, end=end, text=text)


class TranscriptionTests(unittest.TestCase):
    def test_transcribe_audio_maps_whisper_segments_to_milliseconds(self) -> None:
        model = FakeModel(
            [
                segment(0.0, 1.25, " Hello "),
                segment(1.25, 2.5, "world"),
                segment(2.5, 3.0, "   "),
            ]
        )

        with patch("src.transcription._whisper_model", return_value=model) as load_model:
            result = transcribe_audio(
                Path("vocals.wav"),
                model_size="small",
                model_dir="/models/whisper",
                timeout_seconds=30,
            )

        load_model.assert_called_once_with("small", "/models/whisper")
        self.assertEqual(
            result,
            {
                "language": "en",
                "segments": [
                    {"startMs": 0, "endMs": 1250, "text": "Hello"},
                    {"startMs": 1250, "endMs": 2500, "text": "world"},
                ],
                "text": "Hello\nworld",
            },
        )
        self.assertEqual(model.calls[0][0], "vocals.wav")
        self.assertEqual(model.calls[0][1]["beam_size"], 5)
        self.assertTrue(model.calls[0][1]["vad_filter"])

    def test_transcribe_audio_returns_empty_result_when_nothing_is_detected(self) -> None:
        model = FakeModel([], language=None)

        with patch("src.transcription._whisper_model", return_value=model):
            result = transcribe_audio(
                Path("vocals.wav"),
                model_size="small",
                model_dir="/models/whisper",
                timeout_seconds=30,
            )

        self.assertEqual(result, {"language": None, "segments": [], "text": ""})

    def test_transcribe_audio_stops_after_the_processing_deadline(self) -> None:
        model = FakeModel([segment(0.0, 1.0, "one"), segment(1.0, 2.0, "two")])

        with (
            patch("src.transcription._whisper_model", return_value=model),
            patch("src.transcription.time.monotonic", side_effect=[0.0, 0.0, 31.0]),
        ):
            with self.assertRaisesRegex(TimeoutError, "processing limit"):
                transcribe_audio(
                    Path("vocals.wav"),
                    model_size="small",
                    model_dir="/models/whisper",
                    timeout_seconds=30,
                )


if __name__ == "__main__":
    unittest.main()
