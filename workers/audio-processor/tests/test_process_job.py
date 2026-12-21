from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from src.audio import (
    StemOutput,
    convert_stem_to_pcm16,
    run_audio_separator,
    run_demucs,
    run_separation,
    run_spleeter,
)
from src.config import Config
from src.process_job import JobProcessingError, parse_payload, process, stem_output_key
from src.separation_models import SEPARATION_MODEL_IDS, SeparationModel, get_separation_model


PAYLOAD = {
    "jobId": "00000000-0000-0000-0000-000000000001",
    "projectId": "00000000-0000-0000-0000-000000000002",
    "userId": "00000000-0000-0000-0000-000000000003",
    "sourceObjectKey": "users/source/source.wav",
    "model": "2stems",
}


def fake_convert(source: Path, destination: Path, *, timeout_seconds: int) -> Path:
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(source.read_bytes())
    return destination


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


def waveform_peaks(peaks: list[float] | None = None) -> dict[str, object]:
    return {
        "version": 1,
        "algorithm": "ffmpeg-mono-peak-v1",
        "durationMs": 180000,
        "normalization": "global_peak",
        "peaks": peaks or [0.5, 1.0],
    }


class ProcessJobTests(unittest.TestCase):
    def test_payload_requires_uuid_fields_and_supported_model(self) -> None:
        self.assertEqual(parse_payload(json.dumps(PAYLOAD)), PAYLOAD)
        for model_id in SEPARATION_MODEL_IDS:
            payload = {**PAYLOAD, "model": model_id}
            self.assertEqual(parse_payload(json.dumps(payload)), payload)

        with self.assertRaises(JobProcessingError):
            parse_payload(json.dumps({**PAYLOAD, "jobId": "not-a-uuid"}))
        with self.assertRaises(JobProcessingError):
            parse_payload(json.dumps({**PAYLOAD, "model": "3stems"}))
        with self.assertRaises(JobProcessingError):
            parse_payload(json.dumps({**PAYLOAD, "model": "demucs"}))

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
        config = test_config()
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
                patch("src.process_job.run_separation", return_value=outputs) as run_model,
                patch("src.process_job.convert_stem_to_pcm16", side_effect=fake_convert) as convert,
                patch(
                    "src.process_job.generate_waveform_peaks",
                    return_value=waveform_peaks(),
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
        self.assertEqual(run_model.call_args.kwargs["model"], get_separation_model("2stems"))
        self.assertEqual(run_model.call_args.kwargs["timeout_seconds"], 900)
        self.assertEqual(convert.call_count, 2)
        self.assertEqual(upload_file.call_count, 5)

    def test_demucs_job_runs_htdemucs_6s_and_returns_six_stems(self) -> None:
        config = test_config()
        demucs_payload = {**PAYLOAD, "model": "htdemucs_6s"}
        with tempfile.TemporaryDirectory() as temp_dir:
            outputs = []
            for kind in ("vocals", "drums", "bass", "guitar", "piano", "other"):
                path = Path(temp_dir) / f"{kind}.wav"
                path.write_bytes(kind.encode())
                outputs.append(StemOutput(kind, kind.title(), path))
            with (
                patch("src.process_job.load_config", return_value=config),
                patch("src.process_job.download_to_path", return_value=8),
                patch("src.process_job.run_separation", return_value=outputs) as run_model,
                patch("src.process_job.convert_stem_to_pcm16", side_effect=fake_convert),
                patch(
                    "src.process_job.generate_waveform_peaks",
                    return_value=waveform_peaks(),
                ),
                patch(
                    "src.process_job.upload_file",
                    side_effect=lambda _config, *, source, object_key, content_type: source.stat().st_size,
                ),
            ):
                result = process(demucs_payload)

        run_model.assert_called_once()
        self.assertEqual(
            run_model.call_args.kwargs["model"], get_separation_model("htdemucs_6s")
        )
        self.assertEqual(run_model.call_args.kwargs["output_dir"].name, "stems")
        self.assertEqual(
            [stem["stemKind"] for stem in result["stems"]],
            ["vocals", "drums", "bass", "guitar", "piano", "other"],
        )

    def test_process_rejects_empty_source(self) -> None:
        config = test_config()
        with (
            patch("src.process_job.load_config", return_value=config),
            patch("src.process_job.download_to_path", return_value=0),
        ):
            with self.assertRaisesRegex(JobProcessingError, "empty"):
                process(PAYLOAD)

    def test_process_rejects_empty_stem_upload(self) -> None:
        config = test_config()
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
                patch("src.process_job.run_separation", return_value=outputs),
                patch("src.process_job.convert_stem_to_pcm16", side_effect=fake_convert),
                patch(
                    "src.process_job.generate_waveform_peaks",
                    return_value=waveform_peaks([1.0]),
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
        config = test_config()
        with tempfile.TemporaryDirectory() as temp_dir:
            vocals = Path(temp_dir) / "vocals.wav"
            vocals.write_bytes(b"vocals")
            outputs = [StemOutput("vocals", "Vocals", vocals)]
            with (
                patch("src.process_job.load_config", return_value=config),
                patch("src.process_job.download_to_path", return_value=8),
                patch("src.process_job.run_separation", return_value=outputs),
                patch("src.process_job.convert_stem_to_pcm16", side_effect=RuntimeError("ffmpeg failed")),
            ):
                with self.assertRaises(JobProcessingError) as caught:
                    process(PAYLOAD)
        self.assertEqual(caught.exception.code, "stem_conversion_failed")

    def test_process_reports_stem_conversion_timeout(self) -> None:
        config = test_config()
        with tempfile.TemporaryDirectory() as temp_dir:
            vocals = Path(temp_dir) / "vocals.wav"
            vocals.write_bytes(b"vocals")
            outputs = [StemOutput("vocals", "Vocals", vocals)]
            with (
                patch("src.process_job.load_config", return_value=config),
                patch("src.process_job.download_to_path", return_value=8),
                patch("src.process_job.run_separation", return_value=outputs),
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
                        model=get_separation_model("2stems"),
                        timeout_seconds=1,
                    )

    def test_spleeter_logs_successful_stem_generation(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            input_path = Path(temp_dir) / "source.wav"
            stem_dir = Path(temp_dir) / "stems" / input_path.stem
            stem_dir.mkdir(parents=True)
            (stem_dir / "vocals.wav").write_bytes(b"vocals")
            (stem_dir / "accompaniment.wav").write_bytes(b"accompaniment")
            output = StringIO()
            with (
                patch(
                    "src.audio.subprocess.run",
                    return_value=subprocess.CompletedProcess(args=["spleeter"], returncode=0),
                ) as run,
                redirect_stdout(output),
            ):
                stems = run_spleeter(
                    job_id=PAYLOAD["jobId"],
                    input_path=input_path,
                    output_dir=Path(temp_dir) / "stems",
                    model=get_separation_model("2stems"),
                    timeout_seconds=1,
                )

        self.assertEqual(
            run.call_args.args[0][1:6], ["-m", "spleeter", "separate", "-p", "spleeter:2stems"]
        )
        self.assertEqual(
            [(stem.stem_kind, stem.display_name) for stem in stems],
            [("vocals", "Vocals"), ("other", "Accompaniment")],
        )
        logs = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([entry["event"] for entry in logs], ["spleeter_started", "spleeter_completed"])
        self.assertEqual(logs[-1]["jobId"], PAYLOAD["jobId"])
        self.assertEqual({stem["stemKind"] for stem in logs[-1]["stems"]}, {"vocals", "other"})

    def test_demucs_writes_six_expected_stems_and_logs_completion(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            input_path = root / "source.wav"
            stem_dir = root / "output" / "htdemucs_6s" / input_path.stem
            stem_dir.mkdir(parents=True)

            def fake_run(cmd, **kwargs):
                for kind in ("vocals", "drums", "bass", "guitar", "piano", "other"):
                    (stem_dir / f"{kind}.wav").write_bytes(kind.encode())
                return subprocess.CompletedProcess(args=cmd, returncode=0)

            output = StringIO()
            with patch("src.audio.subprocess.run", side_effect=fake_run) as run, redirect_stdout(output):
                stems = run_demucs(
                    job_id=PAYLOAD["jobId"],
                    input_path=input_path,
                    output_dir=root / "output",
                    model=get_separation_model("htdemucs_6s"),
                    timeout_seconds=900,
                )

        cmd = run.call_args.args[0]
        self.assertEqual(cmd[1:5], ["-m", "demucs.separate", "-n", "htdemucs_6s"])
        self.assertEqual(cmd[cmd.index("-d") + 1], "cpu")
        self.assertEqual(run.call_args.kwargs["timeout"], 900)
        self.assertEqual(
            [stem.stem_kind for stem in stems],
            ["vocals", "drums", "bass", "guitar", "piano", "other"],
        )
        logs = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(
            [entry["event"] for entry in logs], ["demucs_started", "demucs_completed"]
        )
        self.assertEqual(logs[-1]["model"], "htdemucs_6s")

    def test_demucs_four_stem_model_uses_its_engine_model(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            input_path = root / "source.wav"
            stem_dir = root / "output" / "mdx_extra" / input_path.stem
            stem_dir.mkdir(parents=True)

            def fake_run(cmd, **kwargs):
                for kind in ("drums", "bass", "vocals", "other"):
                    (stem_dir / f"{kind}.wav").write_bytes(kind.encode())
                return subprocess.CompletedProcess(args=cmd, returncode=0)

            with patch("src.audio.subprocess.run", side_effect=fake_run) as run:
                stems = run_demucs(
                    job_id=PAYLOAD["jobId"],
                    input_path=input_path,
                    output_dir=root / "output",
                    model=get_separation_model("mdx_extra"),
                    timeout_seconds=900,
                )

        cmd = run.call_args.args[0]
        self.assertEqual(cmd[cmd.index("-n") + 1], "mdx_extra")
        self.assertEqual(
            [stem.stem_kind for stem in stems],
            ["vocals", "drums", "bass", "other"],
        )

    def test_spleeter_rejects_duplicate_normalized_stem_kinds(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            input_path = Path(temp_dir) / "source.wav"
            stem_dir = Path(temp_dir) / "stems" / input_path.stem
            stem_dir.mkdir(parents=True)
            (stem_dir / "vocals.wav").write_bytes(b"vocals")
            (stem_dir / "other.wav").write_bytes(b"other")
            (stem_dir / "accompaniment.wav").write_bytes(b"accompaniment")

            with (
                patch(
                    "src.audio.subprocess.run",
                    return_value=subprocess.CompletedProcess(args=["spleeter"], returncode=0),
                ),
                self.assertRaisesRegex(RuntimeError, "duplicate stem"),
            ):
                run_spleeter(
                    job_id=PAYLOAD["jobId"],
                    input_path=input_path,
                    output_dir=Path(temp_dir) / "stems",
                    model=get_separation_model("2stems"),
                    timeout_seconds=1,
                )

    def test_demucs_rejects_unexpected_stem_set(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            input_path = root / "source.wav"
            stem_dir = root / "output" / "mdx" / input_path.stem
            stem_dir.mkdir(parents=True)
            for kind in ("vocals", "drums", "bass"):
                (stem_dir / f"{kind}.wav").write_bytes(kind.encode())

            with (
                patch(
                    "src.audio.subprocess.run",
                    return_value=subprocess.CompletedProcess(args=["demucs"], returncode=0),
                ),
                self.assertRaisesRegex(RuntimeError, "unexpected stems"),
            ):
                run_demucs(
                    job_id=PAYLOAD["jobId"],
                    input_path=input_path,
                    output_dir=root / "output",
                    model=get_separation_model("mdx"),
                    timeout_seconds=900,
                )

    def test_demucs_timeout_is_reported_as_failure(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            with patch(
                "src.audio.subprocess.run",
                side_effect=subprocess.TimeoutExpired(cmd="demucs", timeout=1),
            ):
                with self.assertRaisesRegex(RuntimeError, "processing limit"):
                    run_demucs(
                        job_id=PAYLOAD["jobId"],
                        input_path=Path(temp_dir) / "source.wav",
                        output_dir=Path(temp_dir) / "output",
                        model=get_separation_model("htdemucs_6s"),
                        timeout_seconds=1,
                    )

    def test_audio_separator_writes_expected_stems_and_logs_completion(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            input_path = root / "source.wav"
            output_dir = root / "output"
            model_dir = root / "models"

            def fake_run(cmd, **kwargs):
                output_dir.mkdir(parents=True, exist_ok=True)
                (output_dir / "vocals.wav").write_bytes(b"vocals")
                (output_dir / "other.wav").write_bytes(b"other")
                return subprocess.CompletedProcess(args=cmd, returncode=0)

            output = StringIO()
            with (
                patch("src.audio.subprocess.run", side_effect=fake_run) as run,
                patch("src.audio.AUDIO_SEPARATOR_MODEL_DIR", model_dir),
                redirect_stdout(output),
            ):
                stems = run_audio_separator(
                    job_id=PAYLOAD["jobId"],
                    input_path=input_path,
                    output_dir=output_dir,
                    model=get_separation_model("as_mdxnet_voc_ft"),
                    timeout_seconds=900,
                )

        cmd = run.call_args.args[0]
        self.assertEqual(
            cmd[1:3], ["-c", "from audio_separator.utils.cli import main; main()"]
        )
        self.assertEqual(cmd[cmd.index("-m") + 1], "UVR-MDX-NET-Voc_FT.onnx")
        self.assertEqual(cmd[cmd.index("--output_dir") + 1], str(output_dir))
        self.assertEqual(cmd[cmd.index("--model_file_dir") + 1], str(model_dir))
        self.assertEqual(cmd[cmd.index("--output_format") + 1], "WAV")
        self.assertEqual(cmd[cmd.index("--primary_output_name") + 1], "vocals")
        self.assertEqual(cmd[cmd.index("--secondary_output_name") + 1], "other")
        self.assertEqual(cmd[-1], str(input_path))
        self.assertEqual([stem.stem_kind for stem in stems], ["vocals", "other"])
        logs = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(
            [entry["event"] for entry in logs],
            ["audio_separator_started", "audio_separator_completed"],
        )
        self.assertEqual(logs[-1]["model"], "as_mdxnet_voc_ft")

    def test_audio_separator_instrumental_model_swaps_output_names(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            output_dir = root / "output"

            def fake_run(cmd, **kwargs):
                output_dir.mkdir(parents=True, exist_ok=True)
                (output_dir / "vocals.wav").write_bytes(b"vocals")
                (output_dir / "other.wav").write_bytes(b"other")
                return subprocess.CompletedProcess(args=cmd, returncode=0)

            with (
                patch("src.audio.subprocess.run", side_effect=fake_run) as run,
                patch("src.audio.AUDIO_SEPARATOR_MODEL_DIR", root / "models"),
            ):
                run_audio_separator(
                    job_id=PAYLOAD["jobId"],
                    input_path=root / "source.wav",
                    output_dir=output_dir,
                    model=get_separation_model("as_mdxnet_inst_hq_3"),
                    timeout_seconds=900,
                )

        cmd = run.call_args.args[0]
        self.assertEqual(cmd[cmd.index("--primary_output_name") + 1], "other")
        self.assertEqual(cmd[cmd.index("--secondary_output_name") + 1], "vocals")

    def test_audio_separator_requires_explicit_primary_stem(self) -> None:
        model = SeparationModel(
            id="as_unmapped",
            engine="audio-separator",
            engine_model="unmapped.onnx",
            stems=("vocals", "other"),
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            with self.assertRaisesRegex(ValueError, "primary_stem"):
                run_audio_separator(
                    job_id=PAYLOAD["jobId"],
                    input_path=root / "source.wav",
                    output_dir=root / "output",
                    model=model,
                    timeout_seconds=900,
                )

    def test_audio_separator_registry_declares_primary_stems(self) -> None:
        for model_id in SEPARATION_MODEL_IDS:
            model = get_separation_model(model_id)
            if model.engine == "audio-separator":
                self.assertIn(model.primary_stem, {"vocals", "other"}, model_id)

    def test_audio_separator_rejects_unexpected_stem_set(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            output_dir = root / "output"

            def fake_run(cmd, **kwargs):
                output_dir.mkdir(parents=True, exist_ok=True)
                (output_dir / "vocals.wav").write_bytes(b"vocals")
                return subprocess.CompletedProcess(args=cmd, returncode=0)

            with (
                patch("src.audio.subprocess.run", side_effect=fake_run),
                patch("src.audio.AUDIO_SEPARATOR_MODEL_DIR", root / "models"),
                self.assertRaisesRegex(RuntimeError, "unexpected stems"),
            ):
                run_audio_separator(
                    job_id=PAYLOAD["jobId"],
                    input_path=root / "source.wav",
                    output_dir=output_dir,
                    model=get_separation_model("as_mdxnet_voc_ft"),
                    timeout_seconds=900,
                )

    def test_audio_separator_timeout_is_reported_as_failure(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            with (
                patch(
                    "src.audio.subprocess.run",
                    side_effect=subprocess.TimeoutExpired(cmd="audio-separator", timeout=1),
                ),
                patch("src.audio.AUDIO_SEPARATOR_MODEL_DIR", root / "models"),
            ):
                with self.assertRaisesRegex(RuntimeError, "processing limit"):
                    run_audio_separator(
                        job_id=PAYLOAD["jobId"],
                        input_path=root / "source.wav",
                        output_dir=root / "output",
                        model=get_separation_model("as_mdxnet_voc_ft"),
                        timeout_seconds=1,
                    )

    def test_run_separation_dispatches_by_engine(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            with (
                patch("src.audio.run_spleeter", return_value=[]) as spleeter,
                patch("src.audio.run_demucs", return_value=[]) as demucs,
                patch("src.audio.run_audio_separator", return_value=[]) as audio_separator,
            ):
                run_separation(
                    job_id=PAYLOAD["jobId"],
                    input_path=root / "source.wav",
                    output_dir=root / "stems",
                    model=get_separation_model("4stems"),
                    timeout_seconds=10,
                )
                spleeter.assert_called_once()
                demucs.assert_not_called()

                run_separation(
                    job_id=PAYLOAD["jobId"],
                    input_path=root / "source.wav",
                    output_dir=root / "stems",
                    model=get_separation_model("htdemucs"),
                    timeout_seconds=10,
                )
                demucs.assert_called_once()
                self.assertEqual(
                    demucs.call_args.kwargs["model"], get_separation_model("htdemucs")
                )
                audio_separator.assert_not_called()

                run_separation(
                    job_id=PAYLOAD["jobId"],
                    input_path=root / "source.wav",
                    output_dir=root / "stems",
                    model=get_separation_model("as_vr_vocal_4"),
                    timeout_seconds=10,
                )
                audio_separator.assert_called_once()
                self.assertEqual(
                    audio_separator.call_args.kwargs["model"],
                    get_separation_model("as_vr_vocal_4"),
                )


if __name__ == "__main__":
    unittest.main()
