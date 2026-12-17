import { ref } from "vue";

const DRIFT_CORRECTION_THRESHOLD_SECONDS = 0.5;
const HAVE_FUTURE_DATA = 3;

export type PlaybackAudioElement = {
  currentTime: number;
  duration: number;
  readyState: number;
  volume: number;
  muted: boolean;
  play: () => Promise<void>;
  pause: () => void;
};

export type TrackPlaybackControls = {
  id: string;
  available: boolean;
  muted: boolean;
  solo: boolean;
  volume: number;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function createSynchronizedPlayback() {
  const controls = ref<TrackPlaybackControls[]>([]);
  const currentTime = ref(0);
  const duration = ref(0);
  const isPlaying = ref(false);
  const error = ref("");
  const elements = new Map<string, PlaybackAudioElement>();

  function getControl(trackId: string): TrackPlaybackControls | undefined {
    return controls.value.find((control) => control.id === trackId);
  }

  function applyTrackControls() {
    const soloIsActive = controls.value.some((control) => control.available && control.solo);
    for (const control of controls.value) {
      const element = elements.get(control.id);
      if (!element) continue;
      element.volume = clamp(control.volume, 0, 1);
      element.muted = !control.available || control.muted || (soloIsActive && !control.solo);
    }
  }

  function alignTrack(control: TrackPlaybackControls, force = false) {
    const element = elements.get(control.id);
    if (!element || !control.available || !Number.isFinite(element.duration) || element.duration <= 0) return true;
    const targetTime = clamp(currentTime.value, 0, element.duration);
    if (!force && Math.abs(element.currentTime - targetTime) < DRIFT_CORRECTION_THRESHOLD_SECONDS) return true;
    try {
      element.currentTime = targetTime;
      return true;
    } catch {
      pause();
      error.value = "A track could not seek to the shared playhead. Playback was paused.";
      return false;
    }
  }

  function alignAvailableTracks(exceptTrackId?: string, force = false): boolean {
    for (const control of controls.value) {
      if (control.id === exceptTrackId) continue;
      if (!alignTrack(control, force)) return false;
    }
    return true;
  }

  function configure(trackIds: string[]) {
    pause();
    elements.clear();
    controls.value = trackIds.map((id) => ({
      id,
      available: false,
      muted: false,
      solo: false,
      volume: 0.8
    }));
    currentTime.value = 0;
    duration.value = 0;
    error.value = "";
  }

  function setAudioElement(trackId: string, element: PlaybackAudioElement | null) {
    if (element) {
      elements.set(trackId, element);
      const control = getControl(trackId);
      if (control) {
        applyTrackControls();
        alignTrack(control, true);
      }
    } else {
      elements.delete(trackId);
    }
  }

  function setTrackAvailable(trackId: string, available: boolean) {
    const control = getControl(trackId);
    if (!control) return;
    control.available = available;
    applyTrackControls();
    if (available) alignTrack(control, true);
    if (!available && isPlaying.value) {
      pause();
      error.value = "A track could not be loaded. Playback was paused to keep the stems aligned.";
    }
  }

  function setDuration(trackId: string, value: number) {
    if (!Number.isFinite(value) || value <= 0) return;
    const isSourceTrack = controls.value[0]?.id === trackId;
    if (isSourceTrack || duration.value === 0) duration.value = value;
    alignTrack(
      getControl(trackId) ?? { id: trackId, available: false, muted: false, solo: false, volume: 0.8 },
      true
    );
  }

  function updateFromTrack(trackId: string, value: number) {
    if (!Number.isFinite(value) || value < 0) return;
    const clockTrackId = controls.value.find((control) => control.available)?.id;
    if (trackId !== clockTrackId) return;

    currentTime.value = duration.value > 0 ? clamp(value, 0, duration.value) : value;
    alignAvailableTracks(trackId);
  }

  function seek(value: number) {
    if (!Number.isFinite(value) || duration.value <= 0) return;
    currentTime.value = clamp(value, 0, duration.value);
    alignAvailableTracks(undefined, true);
  }

  async function play(): Promise<boolean> {
    const activeElements = controls.value
      .filter((control) => control.available)
      .map((control) => elements.get(control.id))
      .filter((element): element is PlaybackAudioElement => Boolean(element));

    if (activeElements.length === 0) {
      error.value = "No audio tracks are available to play.";
      return false;
    }
    if (activeElements.some((element) => element.readyState < HAVE_FUTURE_DATA)) {
      error.value = "Audio tracks are still buffering. Try again when they are ready.";
      return false;
    }

    error.value = "";
    if (duration.value > 0 && currentTime.value >= duration.value) seek(0);
    if (!alignAvailableTracks()) return false;
    const results = await Promise.allSettled(activeElements.map((element) => element.play()));
    if (results.some((result) => result.status === "rejected")) {
      pause();
      error.value = "Synchronized playback could not start. Check media access and try again.";
      return false;
    }

    isPlaying.value = true;
    return true;
  }

  function pause() {
    const clockTrackId = controls.value.find((control) => control.available)?.id;
    const clock = clockTrackId ? elements.get(clockTrackId) : undefined;
    if (clock && Number.isFinite(clock.currentTime) && clock.currentTime >= 0) {
      currentTime.value = duration.value > 0 ? clamp(clock.currentTime, 0, duration.value) : clock.currentTime;
    }
    for (const element of elements.values()) element.pause();
    isPlaying.value = false;
  }

  function toggleMute(trackId: string) {
    const control = getControl(trackId);
    if (!control) return;
    control.muted = !control.muted;
    applyTrackControls();
  }

  function toggleSolo(trackId: string) {
    const control = getControl(trackId);
    if (!control) return;
    control.solo = !control.solo;
    applyTrackControls();
  }

  function setVolume(trackId: string, value: number) {
    const control = getControl(trackId);
    if (!control || !Number.isFinite(value)) return;
    control.volume = clamp(value, 0, 1);
    applyTrackControls();
  }

  return {
    controls,
    currentTime,
    duration,
    isPlaying,
    error,
    configure,
    getControl,
    setAudioElement,
    setTrackAvailable,
    setDuration,
    updateFromTrack,
    seek,
    play,
    pause,
    toggleMute,
    toggleSolo,
    setVolume
  };
}
