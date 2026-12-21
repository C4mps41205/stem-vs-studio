from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from src.audio import StemOutput
from src.config import Config
from src.errors import JobProcessingError
from src.lyrics import (
    isolate_vocals,
    parse_lyrics_payload,
    transcribe_vocals,
)


def test_config() -> Config:
    return Config(
        s3_endpoint="http://silo:9000",
        s3_region="us-east-1",
        s3_bucket="stem-vs-studio",
        s3_access_key_id="access",
        s3_secret_access_key="secret",
        s3_force_path_style=True,
        process_timeout_seconds=900,
        whisper_model_size="small",
        whisper_model_dir="/models/whisper",
    )


class LyricsTests(unittest.TestCase):
    def test_parses_optional_vocals_object_key(self) -> None:
        payload = {
            "jobId": "00000000-0000-0000-0000-000000000001",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "users/u/source.wav",
        }
        self.assertEqual(parse_lyrics_payload(json.dumps(payload)), {**payload, "vocalsObjectKey": None})
        self.assertEqual(
            parse_lyrics_payload(json.dumps({**payload, "vocalsObjectKey": "users/u/vocals.wav"}))[
                "vocalsObjectKey"
            ],
            "users/u/vocals.wav",
        )
        with self.assertRaises(JobProcessingError):
            parse_lyrics_payload("{}")
        with self.assertRaises(JobProcessingError):
            parse_lyrics_payload(json.dumps({**payload, "jobId": "nope"}))

    def test_transcribes_segments_and_words(self) -> None:
        words = [
            SimpleNamespace(word="Hello", start=0.1, end=0.4, probability=0.9),
            SimpleNamespace(word="world", start=0.5, end=0.9, probability=0.8),
        ]
        segments = [
            SimpleNamespace(
                start=0.0,
                end=1.0,
                text=" Hello world ",
                words=words,
                avg_logprob=-0.2,
                no_speech_prob=0.1,
            ),
            SimpleNamespace(
                start=1.0,
                end=2.0,
                text=" [noise] ",
                words=[],
                avg_logprob=-2.0,
                no_speech_prob=0.99,
            ),
        ]
        fake_model = SimpleNamespace(
            transcribe=lambda *args, **kwargs: (
                iter(segments),
                SimpleNamespace(language="en"),
            )
        )
        with patch("src.lyrics._whisper_model", return_value=fake_model):
            result = transcribe_vocals(
                Path("vocals.wav"), model_size="small", model_dir="/models", timeout_seconds=10
            )

        self.assertEqual(result["language"], "en")
        self.assertEqual(len(result["segments"]), 1)
        self.assertEqual(result["segments"][0]["startMs"], 0)
        self.assertEqual(result["segments"][0]["endMs"], 1000)
        self.assertEqual(
            [(word["text"], word["startMs"], word["endMs"]) for word in result["segments"][0]["words"]],
            [("Hello", 100, 400), ("world", 500, 900)],
        )
        self.assertEqual(result["text"], "Hello world")

    def test_reuses_a_provided_vocals_stem(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "vocals" / "vocals.wav"
            with patch("src.lyrics.download_to_path", return_value=12) as download:
                path, isolated = isolate_vocals(
                    {"jobId": "job", "sourceObjectKey": "source.wav", "vocalsObjectKey": "vocals.wav"},
                    test_config(),
                    Path(temporary),
                    timeout_seconds=10,
                )
            self.assertFalse(isolated)
            self.assertEqual(path, destination)
            download.assert_called_once()

    def test_runs_spleeter_when_no_vocals_stem_is_available(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            vocals = root / "spleeter" / "source" / "vocals.wav"
            vocals.parent.mkdir(parents=True)
            vocals.write_bytes(b"vocals")
            with (
                patch("src.lyrics.download_to_path", return_value=12),
                patch(
                    "src.lyrics.run_spleeter",
                    return_value=[StemOutput("vocals", "Vocals", vocals)],
                ) as run,
            ):
                path, isolated = isolate_vocals(
                    {"jobId": "job", "sourceObjectKey": "source.wav"},
                    test_config(),
                    root,
                    timeout_seconds=10,
                )
            self.assertTrue(isolated)
            self.assertEqual(path, vocals)
            run.assert_called_once()


if __name__ == "__main__":
    unittest.main()
