from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any
from uuid import UUID

import numpy as np

from .config import load_config
from .errors import JobProcessingError
from .storage import download_to_path

SAMPLE_RATE = 22050
HOP_SIZE = 512
CHROMA_BINS = 288
MAX_ANALYSIS_SECONDS = 600
CONFIDENCE_THRESHOLD = 0.05

HEADS: tuple[tuple[str, int], ...] = (
    ("triad", 73),
    ("bass", 13),
    ("seventh", 4),
    ("ninth", 4),
    ("eleventh", 3),
    ("thirteenth", 3),
)

ARTIFACT_REVISION = "30ca3b290eeed981539a6c8a757da18613972b21"
ARTIFACT_BASE_URL = (
    f"https://huggingface.co/openmirlab/lv-chordia-onnx/resolve/{ARTIFACT_REVISION}"
)
CORE_ARTIFACTS: dict[str, tuple[str, str]] = {
    "model": ("lv_chordia.onnx", "3ab5f4ca5c2a9434e7acba195ba268b9d6e3c6bd6fe801f3fb5351b42358bfc0"),
    "manifest": ("dsp/manifest.json", "a3b8a5b7043c757e8718192ee974d63dd3c458b36b1b7263dbf9f416bb8cad9c"),
    "chords": ("chords.json", "8f5d25b694fc4e581e6a0d6cd9f07648dae2a2e1926a9d3287baaa4a76b62b0b"),
}

_DTYPE_MAP = {
    "<u2": np.uint16,
    "<u4": np.uint32,
    "<f4": np.float32,
    "<f8": np.float64,
}


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _download_verified(
    url: str,
    destination: Path,
    expected_sha256: str,
    *,
    max_bytes: int | None = None,
) -> Path:
    if destination.exists() and _sha256(destination) == expected_sha256:
        return destination
    destination.parent.mkdir(parents=True, exist_ok=True)
    parsed_url = urllib.parse.urlparse(url)
    if parsed_url.scheme != "https" or not parsed_url.netloc:
        raise JobProcessingError(
            "chord_model_unavailable",
            f"Chord artifact URL must be HTTPS: {destination.name}",
        )
    request = urllib.request.Request(url, headers={"User-Agent": "stem-vs-studio-audio-processor"})
    temporary_path: Path | None = None
    try:
        # URL is built from the hardcoded HTTPS HuggingFace revision above and the
        # downloaded artifact is verified against its expected SHA256 below.
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
        with urllib.request.urlopen(request, timeout=120) as response:
            with tempfile.NamedTemporaryFile(
                dir=destination.parent, delete=False, suffix=".part"
            ) as temporary:
                temporary_path = Path(temporary.name)
                total = 0
                while True:
                    block = response.read(1024 * 1024)
                    if not block:
                        break
                    total += len(block)
                    if max_bytes is not None and total > max_bytes:
                        raise JobProcessingError(
                            "chord_model_unavailable",
                            f"Chord artifact is larger than expected: {destination.name}",
                        )
                    temporary.write(block)
        if _sha256(temporary_path) != expected_sha256:
            raise JobProcessingError(
                "chord_model_unavailable",
                f"Downloaded chord artifact failed its SHA256 check: {destination.name}",
            )
        os.replace(temporary_path, destination)
        temporary_path = None
    except urllib.error.URLError as exc:
        raise JobProcessingError(
            "chord_model_unavailable", f"Chord artifact download failed: {exc}"
        ) from exc
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
    return destination


class ChordArtifacts:
    """Pinned LV-Chordia ONNX artifacts with lazy, verified downloads."""

    def __init__(self, directory: Path | None = None) -> None:
        self.directory = directory or Path(
            os.environ.get("LV_CHORDIA_MODEL_DIR", "/tmp/lv-chordia-models")
        )
        self._manifest: dict[str, Any] | None = None
        self._template: list[dict[str, Any]] | None = None
        self._plans: dict[int, dict[str, Any]] = {}

    @staticmethod
    def _safe_filename(value: str) -> str:
        name = Path(value).name
        if not value or value != name or name in (".", ".."):
            raise JobProcessingError(
                "chord_model_unavailable", f"Unsafe chord artifact filename: {value!r}"
            )
        return name

    def _core_path(self, name: str) -> Path:
        filename, _ = CORE_ARTIFACTS[name]
        return self.directory / filename.replace("/", "-")

    def ensure_core(self) -> dict[str, Path]:
        limits = {"model": 20 * 1024 * 1024, "manifest": 1024 * 1024, "chords": 1024 * 1024}
        paths: dict[str, Path] = {}
        for name, (filename, sha256) in CORE_ARTIFACTS.items():
            paths[name] = _download_verified(
                f"{ARTIFACT_BASE_URL}/{filename}",
                self._core_path(name),
                sha256,
                max_bytes=limits[name],
            )
        return paths

    def manifest(self) -> dict[str, Any]:
        if self._manifest is None:
            path = self.ensure_core()["manifest"]
            self._manifest = json.loads(path.read_text(encoding="utf-8"))
        return self._manifest

    def template(self) -> list[dict[str, Any]]:
        if self._template is None:
            path = self.ensure_core()["chords"]
            self._template = json.loads(path.read_text(encoding="utf-8"))
        return self._template

    def plan(self, bin_index: int) -> dict[str, Any]:
        if bin_index in self._plans:
            return self._plans[bin_index]
        manifest = self.manifest()
        entries = manifest.get("entries", [])
        if not (0 <= bin_index < len(entries)):
            raise JobProcessingError("chord_detection_failed", f"Invalid tuning bin: {bin_index}")
        entry = entries[bin_index]
        metadata_name = self._safe_filename(entry["file"])
        metadata_path = self.directory / f"dsp-{metadata_name}"
        _download_verified(
            f"{ARTIFACT_BASE_URL}/dsp/{metadata_name}",
            metadata_path,
            entry["metadataSha256"],
            max_bytes=256 * 1024,
        )
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        if (
            metadata.get("binIndex") != bin_index
            or metadata.get("dataSha256") != entry["sha256"]
        ):
            raise JobProcessingError("chord_detection_failed", "Chord DSP metadata mismatch")
        data_name = self._safe_filename(str(metadata["dataFile"]))
        data_path = self.directory / data_name
        _download_verified(
            f"{ARTIFACT_BASE_URL}/dsp/{data_name}",
            data_path,
            entry["sha256"],
            max_bytes=int(metadata.get("dataBytes") or 16 * 1024 * 1024),
        )
        if data_path.stat().st_size != metadata.get("dataBytes"):
            raise JobProcessingError("chord_detection_failed", "Chord DSP kernel size mismatch")
        plan = hydrate_plan(metadata, data_path.read_bytes())
        self._plans[bin_index] = plan
        return plan


def hann_window(size: int) -> np.ndarray:
    return 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(size) / size)


def hydrate_plan(metadata: dict[str, Any], raw: bytes) -> dict[str, Any]:
    plan = {**metadata, "branches": [dict(branch) for branch in metadata["branches"]]}
    for branch in plan["branches"]:
        for key in ("indices", "indptr", "real", "imag", "denominator"):
            spec = branch[key]
            dtype = _DTYPE_MAP.get(spec["dtype"])
            if dtype is None:
                raise JobProcessingError("chord_detection_failed", "Unknown DSP plan dtype")
            branch[key] = np.frombuffer(
                raw, dtype=dtype, count=spec["length"], offset=spec["offset"]
            )
    return plan


def estimate_tuning(pcm: np.ndarray, sample_rate: int = SAMPLE_RATE) -> tuple[float, int]:
    fft_size, hop = 2048, 512
    window = hann_window(fft_size)
    edges = -0.5 + 0.01 * np.arange(101)
    peaks: list[tuple[float, float]] = []
    frames = 1 + len(pcm) // hop
    for frame_index in range(frames):
        begin = frame_index * hop - fft_size // 2
        frame = np.zeros(fft_size, dtype=np.float64)
        low, high = max(0, begin), min(len(pcm), begin + fft_size)
        if high > low:
            frame[low - begin : high - begin] = pcm[low:high]
        magnitude = np.abs(np.fft.rfft(frame * window))
        maximum = float(magnitude.max(initial=0.0))
        first = int(math.ceil(150 * fft_size / sample_rate))
        end = min(
            len(magnitude) - 1,
            int(math.ceil(min(4000, sample_rate / 2) * fft_size / sample_rate)),
        )
        threshold = 0.1 * maximum
        for bin_index in range(first, end):
            left, middle, right = (
                float(magnitude[bin_index - 1]),
                float(magnitude[bin_index]),
                float(magnitude[bin_index + 1]),
            )
            if not (middle > threshold and middle > left and middle >= right):
                continue
            a = (right + left) - 2 * middle
            b = (right - left) / 2
            shift = 0.0 if abs(b) >= abs(a) else -b / a
            average = (right - left) / 2
            skew = 0.5 * average * shift
            pitch = (bin_index + shift) * sample_rate / fft_size
            peak_magnitude = middle + skew
            if pitch > 0:
                peaks.append((pitch, peak_magnitude))

    if not peaks:
        return 0.0, 50
    median = float(np.median([magnitude for _, magnitude in peaks]))
    histogram = np.zeros(100, dtype=np.int64)
    for pitch, magnitude in peaks:
        if magnitude < median:
            continue
        octave = math.log2(pitch / 27.5)
        residual = (36 * octave) % 1
        if residual >= 0.5:
            residual -= 1
        index = int(np.searchsorted(edges, residual, side="right") - 1)
        if residual == edges[100]:
            index = 99
        if 0 <= index < 100:
            histogram[index] += 1
    bin_index = int(histogram.argmax())
    return float(edges[bin_index]), bin_index


def _resample_half(signal: np.ndarray) -> np.ndarray:
    import soxr

    return (soxr.resample(signal, SAMPLE_RATE, SAMPLE_RATE // 2, quality="HQ") * math.sqrt(2)).astype(
        np.float32
    )


def hybrid_cqt(pcm: np.ndarray, plan: dict[str, Any]) -> np.ndarray:
    if pcm.ndim != 1 or len(pcm) < 2:
        raise JobProcessingError("invalid_audio", "Chord CQT needs mono PCM")
    if plan.get("sampleRate") != SAMPLE_RATE or plan.get("hop") != HOP_SIZE:
        raise JobProcessingError("chord_detection_failed", "Unsupported chord DSP plan")

    signals = [np.asarray(pcm, dtype=np.float32)]
    last_stage = max(branch["stage"] for branch in plan["branches"])
    for _ in range(1, last_stage + 1):
        signals.append(_resample_half(signals[-1]))

    transformed: list[np.ndarray] = []
    for branch in plan["branches"]:
        signal = signals[branch["stage"]]
        size, hop, rows = branch["n_fft"], branch["hop"], branch["rows"]
        frames = 1 + len(signal) // hop
        window = hann_window(size) if branch["window"] == "hann" else np.ones(size)
        bins = size // 2 + 1
        kernel = np.zeros((bins, rows), dtype=np.complex128)
        for row in range(rows):
            for item in range(branch["indptr"][row], branch["indptr"][row + 1]):
                kernel[branch["indices"][item], row] += (
                    branch["real"][item] + 1j * branch["imag"][item]
                )
        output = np.zeros((frames, rows), dtype=np.float32)
        chunk = 512
        for first_frame in range(0, frames, chunk):
            last_frame = min(frames, first_frame + chunk)
            block = np.zeros((last_frame - first_frame, size), dtype=np.float64)
            for offset, frame_index in enumerate(range(first_frame, last_frame)):
                begin = frame_index * hop - size // 2
                low, high = max(0, begin), min(len(signal), begin + size)
                if high > low:
                    block[offset, low - begin : high - begin] = signal[low:high]
            spectrum = np.fft.rfft(block * window, axis=1)
            values = (spectrum if branch["phase"] else np.abs(spectrum)) @ kernel
            values /= branch["denominator"][None, :]
            output[first_frame:last_frame] = np.abs(values).astype(np.float32)
        transformed.append(output)

    frames = min(item.shape[0] for item in transformed)
    data = np.zeros((frames, CHROMA_BINS), dtype=np.float32)
    for branch, item in zip(plan["branches"], transformed):
        data[:, branch["startBin"] : branch["startBin"] + branch["rows"]] = item[:frames]
    return data


def decode_probabilities(
    probabilities: list[np.ndarray], template: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    shapes = [(probabilities[index].shape[0], width) for index, (_, width) in enumerate(HEADS)]
    valid = [
        item
        for item in template
        if all(value < shapes[index][1] for index, value in enumerate(item["array"]))
    ]
    if not valid:
        raise JobProcessingError("chord_detection_failed", "Chord dictionary does not fit model heads")

    frames = shapes[0][0]
    states = len(valid)
    back = np.zeros((frames, states), dtype=np.int32)
    epsilon = 1e-12

    def observation(frame: int, state: int) -> tuple[float, float]:
        values = valid[state]["array"]
        components = 1
        log_probability = math.log(max(epsilon, float(probabilities[0][frame, values[0]])))
        if values[1] >= -1:
            components += 1
            log_probability += math.log(
                max(epsilon, float(probabilities[1][frame, values[1] + 1]))
            )
        for head in range(2, len(HEADS)):
            if values[head] >= 0:
                components += 1
                log_probability += math.log(
                    max(epsilon, float(probabilities[head][frame, values[head]]))
                )
        return log_probability, components

    previous = np.full(states, -np.inf)
    first_observation, _ = observation(0, 0)
    previous[0] = first_observation
    best = 0
    for frame in range(1, frames):
        change = previous[best] - 30
        current = np.empty(states)
        next_best = 0
        for state in range(states):
            observation_value, _ = observation(frame, state)
            same = previous[state]
            current[state] = max(same, change) + observation_value
            back[frame, state] = state if same > change else best
            if current[state] > current[next_best]:
                next_best = state
        previous = current
        best = next_best

    labels = np.zeros(frames, dtype=np.int32)
    labels[-1] = best
    for frame in range(frames - 2, -1, -1):
        labels[frame] = back[frame + 1, labels[frame + 1]]

    output: list[dict[str, Any]] = []
    start = 0
    for frame in range(frames):
        if frame + 1 == frames or labels[frame + 1] != labels[frame]:
            observations = [observation(index, labels[index]) for index in range(start, frame + 1)]
            confidence = float(
                np.mean([math.exp(value / components) for value, components in observations])
            )
            label = valid[labels[frame]]["name"]
            if confidence < CONFIDENCE_THRESHOLD:
                label = "N"
            output.append(
                {
                    "startMs": int(round(start * HOP_SIZE / SAMPLE_RATE * 1000)),
                    "endMs": int(round((frame + 1) * HOP_SIZE / SAMPLE_RATE * 1000)),
                    "label": label,
                    "confidence": round(min(1.0, max(0.0, confidence)), 4),
                }
            )
            start = frame + 1
    return output


def analyze_pcm(
    pcm: np.ndarray,
    *,
    artifacts: ChordArtifacts | None = None,
    session: Any | None = None,
) -> dict[str, Any]:
    import onnxruntime as ort

    artifacts = artifacts or ChordArtifacts()
    core = artifacts.ensure_core()
    tuning, bin_index = estimate_tuning(pcm)
    plan = artifacts.plan(bin_index)
    features = hybrid_cqt(pcm, plan)
    if features.shape[0] == 0:
        raise JobProcessingError("chord_detection_failed", "No chord frames were produced")

    if session is None:
        options = ort.SessionOptions()
        options.intra_op_num_threads = int(os.environ.get("LV_CHORDIA_THREADS", "1"))
        session = ort.InferenceSession(
            str(core["model"]), sess_options=options, providers=["CPUExecutionProvider"]
        )
    outputs = session.run(None, {"cqt": features})
    probabilities = [np.asarray(output, dtype=np.float32) for output in outputs]
    if len(probabilities) != len(HEADS):
        raise JobProcessingError("chord_detection_failed", "Chord model returned wrong heads")
    for index, (probability, (_, width)) in enumerate(zip(probabilities, HEADS)):
        if probability.shape != (features.shape[0], width):
            raise JobProcessingError("chord_detection_failed", f"Invalid chord head {index}")
        if not np.isfinite(probability).all():
            raise JobProcessingError("chord_detection_failed", f"Non-finite chord head {index}")

    chords = decode_probabilities(probabilities, artifacts.template())
    overall = (
        float(np.mean([chord["confidence"] for chord in chords])) if chords else 0.0
    )
    return {
        "model": "lv-chordia-onnx",
        "tuning": tuning,
        "chords": chords,
        "confidence": round(overall, 4),
        "frames": int(features.shape[0]),
        "durationMs": int(round(len(pcm) / SAMPLE_RATE * 1000)),
    }


def analyze_chords(audio_path: Path, *, artifacts: ChordArtifacts | None = None) -> dict[str, Any]:
    import librosa

    try:
        pcm, _ = librosa.load(
            str(audio_path), sr=SAMPLE_RATE, mono=True, duration=MAX_ANALYSIS_SECONDS
        )
    except Exception as exc:
        raise JobProcessingError("invalid_audio", f"Audio could not be decoded: {exc}") from exc
    if len(pcm) < SAMPLE_RATE // 2:
        raise JobProcessingError("invalid_audio", "Audio is too short for chord detection")
    return analyze_pcm(np.asarray(pcm, dtype=np.float32), artifacts=artifacts)


def parse_chords_payload(raw: str) -> dict[str, Any]:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise JobProcessingError("invalid_payload", f"Payload is not valid JSON: {exc.msg}") from exc
    if not isinstance(payload, dict):
        raise JobProcessingError("invalid_payload", "Payload must be a JSON object")
    for key in ("jobId", "projectId", "userId"):
        value = payload.get(key)
        if not isinstance(value, str) or not value.strip():
            raise JobProcessingError("invalid_payload", f"Missing required payload field: {key}")
        try:
            UUID(value)
        except ValueError as exc:
            raise JobProcessingError("invalid_payload", f"{key} must be a UUID") from exc
    source = payload.get("sourceObjectKey")
    if not isinstance(source, str) or not source.strip():
        raise JobProcessingError("invalid_payload", "Missing required payload field: sourceObjectKey")
    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "userId": payload["userId"],
        "sourceObjectKey": source,
    }


def process_chords(payload: dict[str, Any]) -> dict[str, Any]:
    config = load_config()
    with tempfile.TemporaryDirectory(prefix="svs-chords-") as temporary:
        source_name = Path(payload["sourceObjectKey"]).name or "source-audio"
        source_path = Path(temporary) / "source" / source_name
        downloaded = download_to_path(
            config, object_key=payload["sourceObjectKey"], destination=source_path
        )
        if downloaded <= 0:
            raise JobProcessingError("source_download_failed", "Downloaded source file is empty")
        analysis = analyze_chords(source_path)
    return {
        "jobId": payload["jobId"],
        "projectId": payload["projectId"],
        "sourceObjectKey": payload["sourceObjectKey"],
        **analysis,
    }
