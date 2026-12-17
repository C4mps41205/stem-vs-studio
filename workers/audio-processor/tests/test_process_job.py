from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from src.audio import StemOutput, run_spleeter
from src.config import Config
from src.process_job import JobProcessingError, parse_payload, process, stem_output_key


PAYLOAD = {
    "jobId": "00000000-0000-0000-0000-000000000001",
    "projectId": "00000000-0000-0000-0000-000000000002",
    "userId": "00000000-0000-0000-0000-000000000003",
    "sourceObjectKey": "users/source/source.wav",
    "model": "2stems",
}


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
