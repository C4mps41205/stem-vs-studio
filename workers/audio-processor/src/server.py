from __future__ import annotations

import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .chords import parse_chords_payload, process_chords
from .errors import JobProcessingError
from .export_render import parse_export_payload, process_export
from .lyrics import parse_lyrics_payload, process_lyrics
from .process_job import parse_payload, process
from .tempo import parse_tempo_payload, process_tempo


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

    def _read_authorized_body(self) -> str | None:
        token = os.environ.get("PROCESSOR_API_TOKEN", "")
        authorization = self.headers.get("Authorization", "")
        expected = f"Bearer {token}"
        if not token or not hmac.compare_digest(
            authorization.encode("utf-8", "replace"), expected.encode("utf-8")
        ):
            self._send_json(401, {"errorCode": "unauthorized", "errorMessage": "Unauthorized"})
            return None

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(
                400, {"errorCode": "invalid_request", "errorMessage": "Invalid content length"}
            )
            return None
        if content_length <= 0 or content_length > MAX_REQUEST_BYTES:
            self._send_json(
                413, {"errorCode": "invalid_request", "errorMessage": "Request body size is invalid"}
            )
            return None

        try:
            return self.rfile.read(content_length).decode("utf-8")
        except UnicodeDecodeError:
            self._send_json(
                400, {"errorCode": "invalid_payload", "errorMessage": "Request body must be UTF-8"}
            )
            return None

    def do_POST(self) -> None:
        if self.path not in (
            "/v1/jobs/separate",
            "/v1/analyze/tempo",
            "/v1/analyze/chords",
            "/v1/analyze/lyrics",
            "/v1/render/export",
        ):
            self._send_json(404, {"errorCode": "not_found", "errorMessage": "Endpoint not found"})
            return
        raw_payload = self._read_authorized_body()
        if raw_payload is None:
            return
        if self.path == "/v1/analyze/tempo":
            self._handle_tempo(raw_payload)
        elif self.path == "/v1/analyze/chords":
            self._handle_chords(raw_payload)
        elif self.path == "/v1/analyze/lyrics":
            self._handle_lyrics(raw_payload)
        elif self.path == "/v1/render/export":
            self._handle_export(raw_payload)
        else:
            self._handle_separation(raw_payload)

    def _handle_separation(self, raw_payload: str) -> None:
        payload: dict[str, Any] = {}
        try:
            payload = parse_payload(raw_payload)
            _log("job_received", jobId=payload["jobId"], model=payload["model"])
            output = process(payload)
        except JobProcessingError as exc:
            status = 400 if exc.code == "invalid_payload" else 422
            _log("job_rejected", errorCode=exc.code, errorMessage=exc.message[:1000])
            self._send_json(status, {"errorCode": exc.code, "errorMessage": exc.message})
            return
        except Exception as exc:
            _log(
                "job_failed",
                jobId=payload.get("jobId"),
                errorCode="processor_failed",
                errorMessage=str(exc)[:1000],
            )
            self._send_json(500, {"errorCode": "processor_failed", "errorMessage": str(exc)[:2000]})
            return

        _log(
            "job_succeeded",
            jobId=payload["jobId"],
            stems=[
                {
                    "stemKind": stem["stemKind"],
                    "objectKey": stem["objectKey"],
                    "sizeBytes": stem["sizeBytes"],
                }
                for stem in output["stems"]
            ],
        )
        self._send_json(200, {"ok": True, "jobId": payload["jobId"], "output": output})

    def _handle_tempo(self, raw_payload: str) -> None:
        payload: dict[str, Any] = {}
        try:
            payload = parse_tempo_payload(raw_payload)
            _log("tempo_analysis_received", jobId=payload["jobId"], projectId=payload["projectId"])
            output = process_tempo(payload)
        except JobProcessingError as exc:
            status = 400 if exc.code == "invalid_payload" else 422
            _log("tempo_analysis_rejected", errorCode=exc.code, errorMessage=exc.message[:1000])
            self._send_json(
                status, {"errorCode": exc.code, "errorMessage": exc.message[:2000]}
            )
            return
        except Exception as exc:
            _log(
                "tempo_analysis_failed",
                jobId=payload.get("jobId"),
                errorCode="processor_failed",
                errorMessage=str(exc)[:1000],
            )
            self._send_json(500, {"errorCode": "processor_failed", "errorMessage": str(exc)[:2000]})
            return

        _log("tempo_analysis_succeeded", jobId=payload["jobId"], bpm=output.get("bpm"))
        self._send_json(200, {"ok": True, "jobId": payload["jobId"], "output": output})

    def _handle_chords(self, raw_payload: str) -> None:
        payload: dict[str, Any] = {}
        try:
            payload = parse_chords_payload(raw_payload)
            _log(
                "chord_analysis_received",
                jobId=payload["jobId"],
                projectId=payload["projectId"],
            )
            output = process_chords(payload)
        except JobProcessingError as exc:
            status = 400 if exc.code == "invalid_payload" else 422
            _log("chord_analysis_rejected", errorCode=exc.code, errorMessage=exc.message[:1000])
            self._send_json(
                status, {"errorCode": exc.code, "errorMessage": exc.message[:2000]}
            )
            return
        except Exception as exc:
            _log(
                "chord_analysis_failed",
                jobId=payload.get("jobId"),
                errorCode="processor_failed",
                errorMessage=str(exc)[:1000],
            )
            self._send_json(500, {"errorCode": "processor_failed", "errorMessage": str(exc)[:2000]})
            return

        _log(
            "chord_analysis_succeeded",
            jobId=payload["jobId"],
            frames=output.get("frames"),
            chords=len(output.get("chords", [])),
        )
        self._send_json(200, {"ok": True, "jobId": payload["jobId"], "output": output})

    def _handle_lyrics(self, raw_payload: str) -> None:
        payload: dict[str, Any] = {}
        try:
            payload = parse_lyrics_payload(raw_payload)
            _log(
                "lyrics_analysis_received",
                jobId=payload["jobId"],
                projectId=payload["projectId"],
            )
            output = process_lyrics(payload)
        except JobProcessingError as exc:
            status = 400 if exc.code == "invalid_payload" else 422
            _log("lyrics_analysis_rejected", errorCode=exc.code, errorMessage=exc.message[:1000])
            self._send_json(
                status, {"errorCode": exc.code, "errorMessage": exc.message[:2000]}
            )
            return
        except Exception as exc:
            _log(
                "lyrics_analysis_failed",
                jobId=payload.get("jobId"),
                errorCode="processor_failed",
                errorMessage=str(exc)[:1000],
            )
            self._send_json(500, {"errorCode": "processor_failed", "errorMessage": str(exc)[:2000]})
            return

        _log(
            "lyrics_analysis_succeeded",
            jobId=payload["jobId"],
            language=output.get("language"),
            segments=len(output.get("segments", [])),
            separationModel=output.get("separationModel"),
        )
        self._send_json(200, {"ok": True, "jobId": payload["jobId"], "output": output})

    def _handle_export(self, raw_payload: str) -> None:
        payload: dict[str, Any] = {}
        try:
            payload = parse_export_payload(raw_payload)
            _log(
                "export_render_received",
                jobId=payload["jobId"],
                projectId=payload["projectId"],
                timelineVersionId=payload["timelineVersionId"],
            )
            output = process_export(payload)
        except JobProcessingError as exc:
            status = 400 if exc.code == "invalid_payload" else 422
            _log("export_render_rejected", errorCode=exc.code, errorMessage=exc.message[:1000])
            self._send_json(status, {"errorCode": exc.code, "errorMessage": exc.message})
            return
        except Exception as exc:
            _log(
                "export_render_failed",
                jobId=payload.get("jobId"),
                errorCode="processor_failed",
                errorMessage=str(exc)[:1000],
            )
            self._send_json(500, {"errorCode": "processor_failed", "errorMessage": str(exc)[:2000]})
            return

        _log(
            "export_render_succeeded",
            jobId=payload["jobId"],
            objectKey=output["objectKey"],
            sizeBytes=output["sizeBytes"],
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
