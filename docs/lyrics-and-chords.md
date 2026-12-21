# Lyrics and synchronized chords

## Architecture

Lyrics are detected from the project audio by the existing Python processor and
stored in `project_lyrics`. No external lyrics search API is used.

Pipeline for `transcribe_lyrics` jobs:

1. The API resolves the project source file and the `vocals` stem produced by
   the separation model already used for the project. It also records that
   model's identity by matching the vocals file object in the separation job
   output.
2. If no vocals stem exists, the API refuses the lyrics job with
   `vocals_stem_required`. The user must run the normal stem-separation flow
   first; the lyrics recognizer never chooses or replaces the separation model.
3. The processor downloads only the vocals stem and runs `faster-whisper`
   (Whisper, CPU int8) with `word_timestamps=True`, VAD and without
   previous-text conditioning.
4. Segments and words keep millisecond timestamps relative to the original
   track. Very low-confidence, no-speech segments are dropped; the rest keep a
   confidence value.
5. The worker persists text, language, segments (including words), the source
   file id, vocals file id, separation model and ASR model name in
   `project_lyrics`. Reopening a project reuses the row when `source_file_id`
   still matches the project source.
6. The web panel automatically loads stored lyrics. If there is no valid
   analysis it starts the job, shows a loading state and cancels polling when the
   panel closes or the project changes.

## Chord synchronization

The right-side panel renders each lyric segment as a line. Chord events come
from the existing per-track chord analysis pipeline:

- Each chord is assigned to the word whose time range contains the chord start.
- If the chord starts between words it goes to the next word.
- If word timestamps are unavailable, chords are distributed proportionally
  across the line's tokens.
- A chord is assigned to one line only (the line containing its start), so a
  sustained chord is not repeated on every line.
- The active line follows the playback playhead. Auto-scroll can be disabled by
  scrolling manually or with the "Follow playback" toggle.

If no chord analysis exists for the project's source file, the lyrics are shown
without chords and a status message explains why.

## Chord diagrams

Selecting a chord opens the chord inspector:

- **Guitar**: generated shapes for 6, 7 and 8 strings and presets for standard,
  Drop D/C, 7-string, Drop A, 8-string and Drop E tunings. Multiple candidate
  shapes are ranked and the main shape is shown first.
- **Piano**: root position, inversions, an open left-hand-root voicing and a wide
  voicing. Each note is listed with octave and left/right hand.

The shapes are visual aids: guitar fingering is generated from movable forms and
a small open-chord table, not a complete human-verified chord dictionary.

## Licenses

- faster-whisper: MIT (SYSTRAN).
- Whisper model weights: MIT (OpenAI).
- CTranslate2: MIT.
- lv-chordia (chord analysis): MIT (Music X Lab / OpenMIRLab).

The vocal stem comes from the project's existing separation engine and keeps
that engine's own license/attribution.

Whisper weights are downloaded at runtime into the `whisper_models` volume and
are not committed.

## Observed performance

On the local Docker CPU processor, with the Whisper `small` model already cached
and an existing vocals stem: a 256.9-second track produced 18 lyric segments in
about 9 seconds. If the project still needs stem separation, or the Whisper model
has to be downloaded, the job takes longer.

## Known limitations

- Whisper is a speech model: sung words, melismas, backing vocals, screams and
  growls can be misrecognized. The UI shows what the model returned, not invented
  filler.
- Lyrics and chords have different temporal precision; placement is word-level
  when Whisper returns word timestamps.
- Chord overlay depends on an existing chord analysis for the source file.
- Guitar shapes are heuristic and the tuning selector is local to the inspector.
- Model downloads require network access on first use.
