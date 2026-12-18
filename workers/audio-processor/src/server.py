from __future__ import annotations

import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .process_job import (
    JobProcessingError,
    parse_payload,
    parse_transcription_payload,
    process,
    process_transcription,
)


MAX_REQUEST_BYTES = 64 * 1024


def _log(event: str, **fields: Any) -> None:
    print(
        json.dumps(
            {"service": "audio-processor", "event": event, **fields},
            separators=(",", ":"),
            ensure_ascii=True,
        ),
        flush=True,
    )


class ProcessorHandler(BaseHTTPRequestHandler):
    server_version = "StemAudioProcessor/1.0"

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        encoded = json.dumps(body, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {"status": "ok"})
            return
        self._send_json(404, {"errorCode": "not_found", "errorMessage": "Endpoint not found"})

    def do_POST(self) -> None:
        is_transcription = self.path == "/v1/jobs/transcribe"
        if not is_transcription and self.path != "/v1/jobs/separate":
            self._send_json(404, {"errorCode": "not_found", "errorMessage": "Endpoint not found"})
            return

        token = os.environ.get("PROCESSOR_API_TOKEN", "")
        authorization = self.headers.get("Authorization", "")
        if not token or not hmac.compare_digest(authorization, f"Bearer {token}"):
            self._send_json(401, {"errorCode": "unauthorized", "errorMessage": "Unauthorized"})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"errorCode": "invalid_request", "errorMessage": "Invalid content length"})
            return
        if content_length <= 0 or content_length > MAX_REQUEST_BYTES:
            self._send_json(413, {"errorCode": "invalid_request", "errorMessage": "Request body size is invalid"})
            return

        try:
            raw_payload = self.rfile.read(content_length).decode("utf-8")
            if is_transcription:
                payload = parse_transcription_payload(raw_payload)
                _log("job_received", jobId=payload["jobId"], jobType="transcribe_lyrics")
                output = process_transcription(payload)
            else:
                payload = parse_payload(raw_payload)
                _log("job_received", jobId=payload["jobId"], model=payload["model"])
                output = process(payload)
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"errorCode": "invalid_payload", "errorMessage": "Request body must be valid JSON"})
            return
        except JobProcessingError as exc:
            status = 400 if exc.code == "invalid_payload" else 422
            _log("job_rejected", errorCode=exc.code, errorMessage=exc.message[:1000])
            self._send_json(status, {"errorCode": exc.code, "errorMessage": exc.message})
            return
        except Exception as exc:
            _log(
                "job_failed",
                jobId=locals().get("payload", {}).get("jobId"),
                errorCode="processor_failed",
                errorMessage=str(exc)[:1000],
            )
            self._send_json(500, {"errorCode": "processor_failed", "errorMessage": str(exc)[:2000]})
            return

        if is_transcription:
            _log(
                "job_succeeded",
                jobId=payload["jobId"],
                language=output["language"],
                segments=len(output["segments"]),
            )
        else:
            _log(
                "job_succeeded",
                jobId=payload["jobId"],
                stems=[
                    {"stemKind": stem["stemKind"], "objectKey": stem["objectKey"], "sizeBytes": stem["sizeBytes"]}
                    for stem in output["stems"]
                ],
            )
        self._send_json(200, {"ok": True, "jobId": payload["jobId"], "output": output})

    def log_message(self, _format: str, *_args: Any) -> None:
        return


def main() -> None:
    if not os.environ.get("PROCESSOR_API_TOKEN", "").strip():
        raise RuntimeError("PROCESSOR_API_TOKEN is required")
    port = int(os.environ.get("PROCESSOR_PORT", "8000"))
    if not 1 <= port <= 65535:
        raise ValueError("PROCESSOR_PORT must be between 1 and 65535")
    server = ThreadingHTTPServer(("0.0.0.0", port), ProcessorHandler)
    server.daemon_threads = True
    print(json.dumps({"service": "audio-processor", "event": "listening", "port": port}), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
