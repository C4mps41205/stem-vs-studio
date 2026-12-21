# Chord recognition

Per-track chord recognition runs in the Python audio processor and is exposed
through the normal job pipeline. The web client never analyses audio for chords.

## Model and license

- Engine: **lv-chordia** (Large-Vocabulary Chord Transcription via Chord
  Structure Decomposition, ISMIR 2019).
- Runtime format: ONNX, five-model ensemble exported by the lv-chordia project.
- Code and ONNX artifacts: **MIT** (Music X Lab / OpenMIRLab).
- Artifact revision: `30ca3b290eeed981539a6c8a757da18613972b21`.
- Artifacts are downloaded at runtime from
  `https://huggingface.co/openmirlab/lv-chordia-onnx` with SHA-256 verification.
  Nothing is committed to this repository. See
  `workers/audio-processor/THIRD_PARTY_NOTICES.md`.

## Pipeline

1. Decode the track audio to mono 22.05 kHz (maximum 600 seconds).
2. Estimate tuning and select one of the 100 universal CQT plans.
3. Build a 288-bin hybrid CQT with the pinned DSP plan.
4. Run the six-head ONNX model: triad, bass, seventh, ninth, eleventh, thirteenth.
5. Decode with the native-style HMM, merge equal frames and keep timestamps in
   milliseconds relative to the original track.
6. Assign a confidence per segment (geometric mean of the selected head
   probabilities). Low-confidence segments are reported as `N` (no chord).

## Eligibility and storage

The UI offers `View chords` for `guitar`, `piano`, `other`, recorded takes and the
source mix. Vocals, drums, bass and the metronome are excluded. `other` and
`source` carry a lower-precision warning.

Results are stored in `chord_analyses`, keyed by `(file_object_id, model)`, so
reopening the panel or the project reuses the persisted result instead of running
the model again.

## CPU performance

Observed on the local Docker CPU processor:

- Guitar stem, 256.9 seconds of audio: job completed in ~43 seconds
  (about 6x faster than real time), producing 81 chord segments with overall
  confidence 0.91.

## Comparative benchmark

Synthetic, ground-truth chord progressions were run through both the previous
browser FFT/chroma/template detector and the new lv-chordia pipeline. Values are
duration-weighted percentages.

| Case | Old root | New root | Old triad | New triad | New bass |
|---|---:|---:|---:|---:|---:|
| Clean triads | 92.5 | 96.2 | 92.5 | 96.2 | - |
| Distorted power chords | 95.0 | 97.5 | n/a | n/a | - |
| Drop E / D# / D | 91.7 | 96.7 | n/a | n/a | - |
| Sevenths | 50.0 | 98.8 | 50.0 | 98.8 | - |
| Inversions | 90.0 | 95.0 | 90.0 | 95.0 | 2.5 → 71.2 |
| Piano polyphony | 92.5 | 98.8 | 92.5 | 98.8 | - |
| Multi-instrument mix | 95.0 | 98.8 | 95.0 | 98.8 | - |

- Root accuracy: old **86.7%**, new **97.4%**.
- Triad accuracy (cases with triad ground truth): old **84.0%**, new **97.5%**.
- Bass accuracy on inversions: old **2.5%**, new **71.2%**.

These are synthetic cases with known labels, not a claim about every real
recording. Distorted guitars, low tunings, power chords, seventh chords,
inversions, piano polyphony and multi-instrument mixes were included. A real
six-stem guitar track was also processed end-to-end without ground truth:
81 segments, confidence 0.91.
