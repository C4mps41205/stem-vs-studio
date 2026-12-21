from __future__ import annotations

import json
import os
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from src.server import ProcessorHandler


class ProcessorServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), ProcessorHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def setUp(self) -> None:
        self.token_patch = patch.dict(os.environ, {"PROCESSOR_API_TOKEN": "test-token"})
        self.token_patch.start()
        self.process_patch = patch(
            "src.server.process",
            return_value={
                "model": "2stems",
                "sourceObjectKey": "source.wav",
                "stems": [],
                "waveforms": [],
            },
        )
        self.process_mock = self.process_patch.start()

    def tearDown(self) -> None:
        self.process_patch.stop()
        self.token_patch.stop()

    def test_health_endpoint_is_available(self) -> None:
        with urllib.request.urlopen(f"{self.base_url}/health") as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read()), {"status": "ok"})

    def test_job_endpoint_requires_bearer_token(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/jobs/separate",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 401)
        self.process_mock.assert_not_called()

    def test_job_endpoint_validates_payload_and_returns_output(self) -> None:
        payload = {
            "jobId": "00000000-0000-0000-0000-000000000001",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "source.wav",
            "model": "2stems",
        }
        request = urllib.request.Request(
            f"{self.base_url}/v1/jobs/separate",
            data=json.dumps(payload).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(request) as response:
            body = json.loads(response.read())
        self.assertTrue(body["ok"])
        self.assertEqual(body["jobId"], payload["jobId"])
        self.process_mock.assert_called_once()

    def test_tempo_endpoint_requires_bearer_token(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/tempo",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with patch("src.server.process_tempo") as tempo_mock:
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 401)
        tempo_mock.assert_not_called()

    def test_tempo_endpoint_rejects_non_ascii_authorization_header(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/tempo",
            data=b"{}",
            headers={"Authorization": "Bearer tökén", "Content-Type": "application/json"},
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 401)

    def test_tempo_endpoint_rejects_oversized_body(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/tempo",
            data=b"x" * (64 * 1024 + 1),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 413)

    def test_tempo_endpoint_rejects_invalid_payload(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/tempo",
            data=json.dumps({"jobId": "not-a-uuid"}).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 400)

    def test_tempo_endpoint_returns_output(self) -> None:
        output = {
            "bpm": 120.0,
            "timeSignatureNum": 4,
            "timeSignatureDen": 4,
            "beatOffsetMs": 0,
            "tempoMap": [],
            "beatCount": 8,
            "durationMs": 4000,
            "confidence": 0.5,
        }
        payload = {
            "jobId": "00000000-0000-0000-0000-000000000001",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "source.wav",
        }
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/tempo",
            data=json.dumps(payload).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with patch("src.server.process_tempo", return_value=output) as tempo_mock:
            with urllib.request.urlopen(request) as response:
                body = json.loads(response.read())

        self.assertTrue(body["ok"])
        self.assertEqual(body["output"], output)
        tempo_mock.assert_called_once()

    def test_chord_endpoint_requires_bearer_token(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/chords",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with patch("src.server.process_chords") as chords_mock:
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 401)
        chords_mock.assert_not_called()

    def test_chord_endpoint_rejects_invalid_payload(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/chords",
            data=json.dumps({"jobId": "not-a-uuid"}).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 400)

    def test_lyrics_endpoint_requires_bearer_token(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/lyrics",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with patch("src.server.process_lyrics") as lyrics_mock:
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 401)
        lyrics_mock.assert_not_called()

    def test_lyrics_endpoint_rejects_invalid_payload(self) -> None:
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/lyrics",
            data=json.dumps({"jobId": "not-a-uuid"}).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 400)

    def test_lyrics_endpoint_returns_output(self) -> None:
        output = {
            "model": "faster-whisper-small",
            "language": "en",
            "segments": [
                {
                    "startMs": 0,
                    "endMs": 1000,
                    "text": "hello",
                    "confidence": 0.8,
                    "words": [
                        {"startMs": 0, "endMs": 500, "text": "hello", "probability": 0.9}
                    ],
                }
            ],
            "text": "hello",
            "durationMs": 1000,
            "separationModel": "htdemucs_6s",
        }
        payload = {
            "jobId": "00000000-0000-0000-0000-000000000001",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "source.wav",
            "vocalsObjectKey": "vocals.wav",
        }
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/lyrics",
            data=json.dumps(payload).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with patch("src.server.process_lyrics", return_value=output) as lyrics_mock:
            with urllib.request.urlopen(request) as response:
                body = json.loads(response.read())

        self.assertTrue(body["ok"])
        self.assertEqual(body["output"], output)
        lyrics_mock.assert_called_once()

    def test_chord_endpoint_returns_output(self) -> None:
        output = {
            "model": "lv-chordia-onnx",
            "tuning": 0.0,
            "chords": [{"startMs": 0, "endMs": 1000, "label": "C:maj", "confidence": 0.8}],
            "confidence": 0.8,
            "frames": 43,
            "durationMs": 1000,
        }
        payload = {
            "jobId": "00000000-0000-0000-0000-000000000001",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "source.wav",
        }
        request = urllib.request.Request(
            f"{self.base_url}/v1/analyze/chords",
            data=json.dumps(payload).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with patch("src.server.process_chords", return_value=output) as chords_mock:
            with urllib.request.urlopen(request) as response:
                body = json.loads(response.read())

        self.assertTrue(body["ok"])
        self.assertEqual(body["output"], output)
        chords_mock.assert_called_once()


if __name__ == "__main__":
    unittest.main()
