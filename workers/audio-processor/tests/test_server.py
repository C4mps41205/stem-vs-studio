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
        self.transcribe_patch = patch(
            "src.server.process_transcription",
            return_value={
                "language": "en",
                "segments": [{"startMs": 0, "endMs": 1000, "text": "hello"}],
                "text": "hello",
            },
        )
        self.transcribe_mock = self.transcribe_patch.start()

    def tearDown(self) -> None:
        self.transcribe_patch.stop()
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

    def test_transcription_endpoint_validates_payload_and_returns_output(self) -> None:
        payload = {
            "jobId": "00000000-0000-0000-0000-000000000001",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "users/00000000-0000-0000-0000-000000000003/uploads/source.wav",
            "vocalsObjectKey": "users/00000000-0000-0000-0000-000000000003/projects/00000000-0000-0000-0000-000000000002/stems/job/vocals.wav",
        }

        unauthorized = urllib.request.Request(
            f"{self.base_url}/v1/jobs/transcribe",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(unauthorized)
        self.assertEqual(error.exception.code, 401)
        self.transcribe_mock.assert_not_called()

        request = urllib.request.Request(
            f"{self.base_url}/v1/jobs/transcribe",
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
        self.assertEqual(body["output"]["language"], "en")
        self.transcribe_mock.assert_called_once()

    def test_transcription_endpoint_rejects_invalid_payloads(self) -> None:
        payload = {
            "jobId": "not-a-uuid",
            "projectId": "00000000-0000-0000-0000-000000000002",
            "userId": "00000000-0000-0000-0000-000000000003",
            "sourceObjectKey": "users/00000000-0000-0000-0000-000000000003/uploads/source.wav",
        }
        request = urllib.request.Request(
            f"{self.base_url}/v1/jobs/transcribe",
            data=json.dumps(payload).encode(),
            headers={
                "Authorization": "Bearer test-token",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request)
        self.assertEqual(error.exception.code, 400)
        self.transcribe_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
