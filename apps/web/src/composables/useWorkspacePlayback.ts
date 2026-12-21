import { ref, watch, type Ref } from "vue";
import { createSynchronizedPlayback } from "../services/audio-playback";
import { createMetronome } from "../services/metronome";
import {
  compensateAudibleTime,
  createPitchShift,
  MAX_SEMITONES,
  MIN_SEMITONES,
} from "../services/pitch-shift";

export function useWorkspacePlayback(options: {
  workspaceRoot: Ref<HTMLElement | null>;
  getBpm: () => number;
  getBeatOffsetMs: () => number;
  getBeatsPerBar: () => number;
  pitchOffset: Ref<number>;
  getMetronomeTrackId: () => string | null;
}) {
  const {
    workspaceRoot,
    getBpm,
    getBeatOffsetMs,
    getBeatsPerBar,
    pitchOffset,
    getMetronomeTrackId,
  } = options;
  const pitchNotice = ref("");
  const pitchUnavailable = ref(false);
  const pitchLatency = ref(0);
  const playback = createSynchronizedPlayback();
  const metronome = createMetronome();
  const pitchShift = createPitchShift({
    onWorkletError: () => {
      pitchUnavailable.value = true;
      pitchNotice.value =
        "Pitch shifting is unavailable in this browser. Playback continues at the original key.";
    },
    onWorkletReady: () => {
      pitchUnavailable.value = false;
      pitchNotice.value = "";
    },
  });
  let playheadFrame = 0;

  async function startPlayback() {
    // Resume before playing so the shifted graph never starts against a suspended context.
    await pitchShift.resume();
    const started = await playback.play();
    if (!started) await pitchShift.suspend();
  }

  function pausePlayback() {
    playback.pause();
  }

  function changePitch(delta: number) {
    setPitch(pitchOffset.value + delta);
  }

  function setPitch(value: number) {
    const next = Math.max(MIN_SEMITONES, Math.min(MAX_SEMITONES, Math.round(value)));
    pitchOffset.value = next;
    void pitchShift.setSemitones(next);
  }

  function resetPitch() {
    setPitch(0);
  }

  function renderPlayhead() {
    const total = playback.duration.value;
    const playing = playback.isPlaying.value;
    // The worklet buffers the music, so the element clock leads what is audible.
    const latency = playing ? pitchShift.latencySeconds() : 0;
    pitchLatency.value = latency;
    const time = playing
      ? compensateAudibleTime(playback.clockTime(), latency)
      : playback.currentTime.value;
    const fraction = total > 0 ? Math.min(1, Math.max(0, time / total)) : 0;
    workspaceRoot.value?.style.setProperty("--svs-progress", String(fraction));
  }

  function playheadLoop() {
    renderPlayhead();
    playheadFrame = playback.isPlaying.value ? requestAnimationFrame(playheadLoop) : 0;
  }

  watch(playback.isPlaying, (playing) => {
    if (playing && !playheadFrame && typeof requestAnimationFrame === "function") {
      playheadFrame = requestAnimationFrame(playheadLoop);
    }
  });

  watch(() => playback.currentTime.value, renderPlayhead);

  function metronomeConfig() {
    const metronomeTrackId = getMetronomeTrackId();
    const control = metronomeTrackId ? playback.getControl(metronomeTrackId) : undefined;
    const soloActive = playback.controls.value.some((item) => item.available && item.solo);
    return {
      bpm: getBpm(),
      beatOffsetMs: getBeatOffsetMs(),
      beatsPerBar: getBeatsPerBar(),
      volume: control?.volume ?? 0.8,
      muted: !control || control.muted || (soloActive && !control.solo),
      latencySeconds: pitchLatency.value,
    };
  }

  watch(playback.isPlaying, (playing) => {
    if (playing && getMetronomeTrackId()) {
      metronome.start(
        playback.currentTime.value,
        () => playback.currentTime.value,
        metronomeConfig
      );
    } else {
      metronome.stop();
    }
    if (!playing) void pitchShift.suspend();
  });

  function disposePlayback() {
    if (playheadFrame) cancelAnimationFrame(playheadFrame);
    playheadFrame = 0;
    metronome.stop();
    playback.pause();
    pitchShift.dispose();
  }

  return {
    playback,
    metronome,
    pitchShift,
    pitchNotice,
    pitchUnavailable,
    pitchLatency,
    startPlayback,
    pausePlayback,
    changePitch,
    setPitch,
    resetPitch,
    disposePlayback,
  };
}
