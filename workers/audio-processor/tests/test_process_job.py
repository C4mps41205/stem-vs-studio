from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from src.audio import StemOutput, convert_stem_to_pcm16, run_spleeter
from src.config import Config
from src.process_job import (
    JobProcessingError,
    parse_payload,
    parse_transcription_payload,
    process,
    process_transcription,
    stem_output_key,
)


PAYLOAD = {
    "jobId": "00000000-0000-0000-0000-000000000001",
    "projectId": "00000000-0000-0000-0000-000000000002",
    "userId": "00000000-0000-0000-0000-000000000003",
    "sourceObjectKey": "users/source/source.wav",
    "model": "2stems",
}

TRANSCRIBE_PAYLOAD = {
    "jobId": "00000000-0000-0000-0000-000000000001",
    "projectId": "00000000-0000-0000-0000-000000000002",
    "userId": "00000000-0000-0000-0000-000000000003",
    "sourceObjectKey": "users/00000000-0000-0000-0000-000000000003/uploads/source.wav",
    "vocalsObjectKey": "users/00000000-0000-0000-0000-000000000003/projects/00000000-0000-0000-0000-000000000002/stems/job/vocals.wav",
}

TRANSCRIPTION_OUTPUT = {
    "language": "en",
    "segments": [
        {"startMs": 0, "endMs": 1000, "text": "hello"},
        {"startMs": 1000, "endMs": 2000, "text": "world"},
    ],
    "text": "hello\nworld",
}


def fake_convert(source: Path, destination: Path, *, timeout_seconds: int) -> Path:
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(source.read_bytes())
    return destination


class ProcessJobTests(unittest.TestCase):
    def test_payload_requires_uuid_fields_and_supported_model(self) -> None:
        self.assertEqual(parse_payload(json.dumps(PAYLOAD)), PAYLOAD)

        with self.assertRaises(JobProcessingError):
            parse_payload(json.dumps({**PAYLOAD, "jobId": "not-a-uuid"}))
        with self.assertRaises(JobProcessingError):
            parse_payload(json.dumps({**PAYLOAD, "model": "3stems"}))

    def test_stem_key_is_namespaced_by_user_project_and_job(self) -> None:
        key = stem_output_key(
            user_id=PAYLOAD["userId"],
            project_id=PAYLOAD["projectId"],
            job_id=PAYLOAD["jobId"],
            stem_kind="vocals",
        )
        self.assertEqual(
            key,
            f"users/{PAYLOAD['userId']}/projects/{PAYLOAD['projectId']}/stems/{PAYLOAD['jobId']}/vocals.wav",
        )
        with self.assertRaises(JobProcessingError):
            stem_output_key(user_id="u", project_id="p", job_id="j", stem_kind="../../other")

    def test_process_returns_uploaded_stem_metadata_without_database_access(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            vocals = Path(temp_dir) / "vocals.wav"
            other = Path(temp_dir) / "other.wav"
            vocals.write_bytes(b"vocals")
            other.write_bytes(b"other")
            outputs = [
                StemOutput("vocals", "Vocals", vocals),
                StemOutput("other", "Accompaniment", other),
            ]
            with (
                patch("src.process_job.load_config", return_value=config),
                patch("src.process_job.download_to_path", return_value=8),
                patch("src.process_job.run_spleeter", return_value=outputs) as run_spleeter,
                patch("src.process_job.convert_stem_to_pcm16", side_effect=fake_convert) as convert,
                patch(
                    "src.process_job.generate_waveform_peaks",
                    return_value={
                        "version": 1,
                        "algorithm": "ffmpeg-mono-peak-v1",
                        "durationMs": 180000,
                        "normalization": "global_peak",
                        "peaks": [0.5, 1.0],
                    },
                ),
                patch(
                    "src.process_job.upload_file",
                    side_effect=lambda _config, *, source, object_key, content_type: source.stat().st_size,
                ) as upload_file,
            ):
                result = process(PAYLOAD)

        self.assertEqual([stem["stemKind"] for stem in result["stems"]], ["vocals", "other"])
        self.assertEqual([stem["sizeBytes"] for stem in result["stems"]], [6, 5])
        self.assertEqual([waveform["audioObjectKey"] for waveform in result["waveforms"]], [
            PAYLOAD["sourceObjectKey"],
            result["stems"][0]["objectKey"],
            result["stems"][1]["objectKey"],
        ])
        self.assertTrue(all(waveform["sizeBytes"] > 0 for waveform in result["waveforms"]))
        self.assertEqual(run_spleeter.call_args.kwargs["timeout_seconds"], 900)
        self.assertEqual(convert.call_count, 2)
        self.assertEqual(upload_file.call_count, 5)

    def test_process_rejects_empty_source(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
        )
        with (
            patch("src.process_job.load_config", return_value=config),
            patch("src.process_job.download_to_path", return_value=0),
        ):
            with self.assertRaisesRegex(JobProcessingError, "empty"):
                process(PAYLOAD)

    def test_process_rejects_empty_stem_upload(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            vocals = Path(temp_dir) / "vocals.wav"
            other = Path(temp_dir) / "other.wav"
            vocals.write_bytes(b"vocals")
            other.write_bytes(b"other")
            outputs = [
                StemOutput("vocals", "Vocals", vocals),
                StemOutput("other", "Accompaniment", other),
            ]
            with (
                patch("src.process_job.load_config", return_value=config),
                patch("src.process_job.download_to_path", return_value=8),
                patch("src.process_job.run_spleeter", return_value=outputs),
                patch("src.process_job.convert_stem_to_pcm16", side_effect=fake_convert),
                patch(
                    "src.process_job.generate_waveform_peaks",
                    return_value={
                        "version": 1,
                        "algorithm": "ffmpeg-mono-peak-v1",
                        "durationMs": 180000,
                        "normalization": "global_peak",
                        "peaks": [1.0],
                    },
                ),
                patch(
                    "src.process_job.upload_file",
                    side_effect=lambda _config, *, source, object_key, content_type:
                        source.stat().st_size if object_key.endswith(".waveform-v1.json") else 0,
                ),
            ):
                with self.assertRaisesRegex(JobProcessingError, "Uploaded stem is empty"):
                    process(PAYLOAD)

    def test_convert_stem_to_pcm16_uses_limiter_and_16_bit_pcm(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "vocals.wav"
            source.write_bytes(b"float32")
            destination = Path(temp_dir) / "converted" / "vocals.wav"

            def fake_run(cmd, **kwargs):
                target = Path(cmd[-1])
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(b"pcm16")
                return subprocess.CompletedProcess(args=cmd, returncode=0)

            with patch("src.audio.subprocess.run", side_effect=fake_run) as run:
                result = convert_stem_to_pcm16(source, destination, timeout_seconds=30)

        self.assertEqual(result, destination)
        cmd = run.call_args.args[0]
        self.assertEqual(cmd[0], "ffmpeg")
        self.assertEqual(cmd[cmd.index("-af") + 1], "alimiter=limit=0.95")
        self.assertEqual(cmd[cmd.index("-c:a") + 1], "pcm_s16le")
        self.assertEqual(cmd[cmd.index("-ar") + 1], "44100")
        self.assertEqual(cmd[cmd.index("-ac") + 1], "2")
        self.assertEqual(run.call_args.kwargs["timeout"], 30)

    def test_convert_stem_to_pcm16_raises_on_ffmpeg_failure(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            source = Path(temp_dir) / "vocals.wav"
            source.write_bytes(b"float32")
            destination = Path(temp_dir) / "converted" / "vocals.wav"
            with patch(
                "src.audio.subprocess.run",
                return_value=subprocess.CompletedProcess(args=["ffmpeg"], returncode=1, stderr="encoder boom"),
            ):
                with self.assertRaisesRegex(RuntimeError, "encoder boom"):
                    convert_stem_to_pcm16(source, destination, timeout_seconds=30)

    def test_process_reports_stem_conversion_failure(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            vocals = Path(temp_dir) / "vocals.wav"
            vocals.write_bytes(b"vocals")
            outputs = [StemOutput("vocals", "Vocals", vocals)]
            with (
                patch("src.process_job.load_config", return_value=config),
                patch("src.process_job.download_to_path", return_value=8),
                patch("src.process_job.run_spleeter", return_value=outputs),
                patch("src.process_job.convert_stem_to_pcm16", side_effect=RuntimeError("ffmpeg failed")),
            ):
                with self.assertRaises(JobProcessingError) as caught:
                    process(PAYLOAD)
        self.assertEqual(caught.exception.code, "stem_conversion_failed")

    def test_process_reports_stem_conversion_timeout(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            vocals = Path(temp_dir) / "vocals.wav"
            vocals.write_bytes(b"vocals")
            outputs = [StemOutput("vocals", "Vocals", vocals)]
            with (
                patch("src.process_job.load_config", return_value=config),
                patch("src.process_job.download_to_path", return_value=8),
                patch("src.process_job.run_spleeter", return_value=outputs),
                patch("src.process_job.convert_stem_to_pcm16", side_effect=TimeoutError("conversion timed out")),
            ):
                with self.assertRaises(JobProcessingError) as caught:
                    process(PAYLOAD)
        self.assertEqual(caught.exception.code, "processing_timeout")

    def test_spleeter_timeout_is_reported_as_failure(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            with patch(
                "src.audio.subprocess.run",
                side_effect=subprocess.TimeoutExpired(cmd="spleeter", timeout=1),
            ):
                with self.assertRaisesRegex(RuntimeError, "processing limit"):
                    run_spleeter(
                        job_id=PAYLOAD["jobId"],
                        input_path=Path(temp_dir) / "source.wav",
                        output_dir=Path(temp_dir) / "stems",
                        model="2stems",
                        timeout_seconds=1,
                    )

    def test_transcription_payload_validates_ids_and_optional_vocals(self) -> None:
        self.assertEqual(
            parse_transcription_payload(json.dumps(TRANSCRIBE_PAYLOAD)), TRANSCRIBE_PAYLOAD
        )

        without_vocals = {
            key: value for key, value in TRANSCRIBE_PAYLOAD.items() if key != "vocalsObjectKey"
        }
        self.assertIsNone(
            parse_transcription_payload(json.dumps(without_vocals))["vocalsObjectKey"]
        )

        with self.assertRaises(JobProcessingError):
            parse_transcription_payload(json.dumps({**TRANSCRIBE_PAYLOAD, "jobId": "not-a-uuid"}))
        with self.assertRaises(JobProcessingError):
            parse_transcription_payload(
                json.dumps({**TRANSCRIBE_PAYLOAD, "vocalsObjectKey": "users/other/vocals.wav"})
            )
        with self.assertRaises(JobProcessingError):
            parse_transcription_payload(
                json.dumps({**TRANSCRIBE_PAYLOAD, "vocalsObjectKey": 123})
            )

    def test_process_transcription_prefers_the_vocals_stem(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
            whisper_model_size="base",
            whisper_model_dir="/models/whisper",
        )
        with (
            patch("src.process_job.load_config", return_value=config),
            patch("src.process_job.download_to_path", return_value=8) as download,
            patch("src.process_job.transcribe_audio", return_value=TRANSCRIPTION_OUTPUT) as transcribe,
        ):
            result = process_transcription(TRANSCRIBE_PAYLOAD)

        self.assertEqual(result, TRANSCRIPTION_OUTPUT)
        self.assertEqual(
            download.call_args.kwargs["object_key"], TRANSCRIBE_PAYLOAD["vocalsObjectKey"]
        )
        self.assertEqual(transcribe.call_args.kwargs["model_size"], "base")
        self.assertEqual(transcribe.call_args.kwargs["model_dir"], "/models/whisper")
        self.assertEqual(transcribe.call_args.kwargs["timeout_seconds"], 900)

    def test_process_transcription_falls_back_to_the_source(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
        )
        payload = {key: value for key, value in TRANSCRIBE_PAYLOAD.items() if key != "vocalsObjectKey"}
        with (
            patch("src.process_job.load_config", return_value=config),
            patch("src.process_job.download_to_path", return_value=8) as download,
            patch("src.process_job.transcribe_audio", return_value=TRANSCRIPTION_OUTPUT),
        ):
            process_transcription(payload)

        self.assertEqual(download.call_args.kwargs["object_key"], payload["sourceObjectKey"])

    def test_process_transcription_reports_empty_downloads_and_timeouts(self) -> None:
        config = Config(
            s3_endpoint="http://silo:9000",
            s3_region="us-east-1",
            s3_bucket="stem-vs-studio",
            s3_access_key_id="access",
            s3_secret_access_key="secret",
            s3_force_path_style=True,
            process_timeout_seconds=900,
        )
        with (
            patch("src.process_job.load_config", return_value=config),
            patch("src.process_job.download_to_path", return_value=0),
        ):
            with self.assertRaises(JobProcessingError) as caught:
                process_transcription(TRANSCRIBE_PAYLOAD)
        self.assertEqual(caught.exception.code, "source_download_failed")

        with (
            patch("src.process_job.load_config", return_value=config),
            patch("src.process_job.download_to_path", return_value=8),
            patch("src.process_job.transcribe_audio", side_effect=TimeoutError("too slow")),
        ):
            with self.assertRaises(JobProcessingError) as caught:
                process_transcription(TRANSCRIBE_PAYLOAD)
        self.assertEqual(caught.exception.code, "processing_timeout")

        with (
            patch("src.process_job.load_config", return_value=config),
            patch("src.process_job.download_to_path", return_value=8),
            patch("src.process_job.transcribe_audio", side_effect=RuntimeError("model boom")),
        ):
            with self.assertRaises(JobProcessingError) as caught:
                process_transcription(TRANSCRIBE_PAYLOAD)
        self.assertEqual(caught.exception.code, "transcription_failed")

    def test_spleeter_logs_successful_stem_generation(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            input_path = Path(temp_dir) / "source.wav"
            stem_dir = Path(temp_dir) / "stems" / input_path.stem
            stem_dir.mkdir(parents=True)
            (stem_dir / "vocals.wav").write_bytes(b"vocals")
            (stem_dir / "other.wav").write_bytes(b"other")
            output = StringIO()
            with (
                patch(
                    "src.audio.subprocess.run",
                    return_value=subprocess.CompletedProcess(args=["spleeter"], returncode=0),
                ),
                redirect_stdout(output),
            ):
                run_spleeter(
                    job_id=PAYLOAD["jobId"],
                    input_path=input_path,
                    output_dir=Path(temp_dir) / "stems",
                    model="2stems",
                    timeout_seconds=1,
                )

        logs = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([entry["event"] for entry in logs], ["spleeter_started", "spleeter_completed"])
        self.assertEqual(logs[-1]["jobId"], PAYLOAD["jobId"])
        self.assertEqual({stem["stemKind"] for stem in logs[-1]["stems"]}, {"vocals", "other"})


if __name__ == "__main__":
    unittest.main()
