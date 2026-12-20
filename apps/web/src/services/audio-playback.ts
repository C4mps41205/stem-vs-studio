import { ref } from "vue";

const DRIFT_CORRECTION_THRESHOLD_SECONDS = 1.5;
const DRIFT_CORRECTION_INTERVAL_MS = 5000;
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
  pan: number;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function createSynchronizedPlayback() {
  const controls = ref<TrackPlaybackControls[]>([]);
  const currentTime = ref(0);
  const duration = ref(0);
  const isPlaying = ref(false);
  const masterVolume = ref(1);
  const error = ref("");
  const elements = new Map<string, PlaybackAudioElement>();
  const lastCorrection = new Map<string, number>();

  function getControl(trackId: string): TrackPlaybackControls | undefined {
    return controls.value.find((control) => control.id === trackId);
  }

  function applyTrackControls() {
    const soloIsActive = controls.value.some((control) => control.available && control.solo);
    for (const control of controls.value) {
      const element = elements.get(control.id);
      if (!element) continue;
      element.volume = clamp(control.volume * masterVolume.value, 0, 1);
      element.muted = !control.available || control.muted || (soloIsActive && !control.solo);
    }
  }

  function alignTrack(control: TrackPlaybackControls, force = false) {
    const element = elements.get(control.id);
    if (
      !element ||
      !control.available ||
      !Number.isFinite(element.duration) ||
      element.duration <= 0
    )
      return true;
    const targetTime = clamp(currentTime.value, 0, element.duration);
    if (!force) {
      if (Math.abs(element.currentTime - targetTime) < DRIFT_CORRECTION_THRESHOLD_SECONDS)
        return true;
      if (element.readyState < HAVE_FUTURE_DATA) return true;
      const now = Date.now();
      if (now - (lastCorrection.get(control.id) ?? 0) < DRIFT_CORRECTION_INTERVAL_MS) return true;
      lastCorrection.set(control.id, now);
    }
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
    lastCorrection.clear();
    controls.value = trackIds.map((id) => ({
      id,
      available: false,
      muted: false,
      solo: false,
      volume: 0.8,
      pan: 0,
    }));
    currentTime.value = 0;
    duration.value = 0;
    error.value = "";
  }

  function setAudioElement(trackId: string, element: PlaybackAudioElement | null) {
    if (!element) {
      elements.delete(trackId);
      return;
    }
    if (elements.get(trackId) === element) return;
    elements.set(trackId, element);
    const control = getControl(trackId);
    if (control) {
      applyTrackControls();
      alignTrack(control, true);
    }
  }

  function setTrackAvailable(trackId: string, available: boolean) {
    const control = getControl(trackId);
    if (!control) return;
    const wasAvailable = control.available;
    if (available && isPlaying.value && !wasAvailable) {
      pause();
      control.available = true;
      applyTrackControls();
      alignAvailableTracks(undefined, true);
      error.value =
        "A track became available during playback. Playback was paused to keep the stems aligned.";
      return;
    }

    control.available = available;
    applyTrackControls();
    if (available && !isPlaying.value) alignTrack(control, true);
    if (!available && wasAvailable && isPlaying.value) {
      pause();
      error.value = "A track could not be loaded. Playback was paused to keep the stems aligned.";
    }
  }

  function setDuration(trackId: string, value: number) {
    if (!Number.isFinite(value) || value <= 0) return;
    const isSourceTrack = controls.value[0]?.id === trackId;
    if (isSourceTrack || duration.value === 0) duration.value = value;
  }

  function updateFromTrack(trackId: string, value: number) {
    if (!Number.isFinite(value) || value < 0) return;
    const clockTrackId = controls.value.find((control) => control.available)?.id;
    if (trackId !== clockTrackId) return;

    currentTime.value = duration.value > 0 ? clamp(value, 0, duration.value) : value;
  }

  function seek(value: number) {
    if (!Number.isFinite(value) || duration.value <= 0) return;
    currentTime.value = clamp(value, 0, duration.value);
    alignAvailableTracks(undefined, true);
  }

  function clockTime(): number {
    const clockTrackId = controls.value.find((control) => control.available)?.id;
    const element = clockTrackId ? elements.get(clockTrackId) : undefined;
    if (element && Number.isFinite(element.currentTime)) return element.currentTime;
    return currentTime.value;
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

    error.value = "";
    if (duration.value > 0 && currentTime.value >= duration.value) seek(0);
    if (!alignAvailableTracks()) return false;
    const results = await Promise.allSettled(activeElements.map((element) => element.play()));
    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    );
    if (failure) {
      pause();
      const reason =
        failure.reason instanceof Error ? failure.reason.message : String(failure.reason ?? "");
      error.value = reason
        ? `Synchronized playback could not start: ${reason}`
        : "Synchronized playback could not start. Check media access and try again.";
      return false;
    }

    isPlaying.value = true;
    return true;
  }

  function pause() {
    const clockTrackId = controls.value.find((control) => control.available)?.id;
    const clock = clockTrackId ? elements.get(clockTrackId) : undefined;
    if (clock && Number.isFinite(clock.currentTime) && clock.currentTime >= 0) {
      currentTime.value =
        duration.value > 0 ? clamp(clock.currentTime, 0, duration.value) : clock.currentTime;
    }
    for (const element of elements.values()) element.pause();
    isPlaying.value = false;
  }

  function addTrack(trackId: string) {
    if (controls.value.some((control) => control.id === trackId)) return;
    controls.value = [
      ...controls.value,
      { id: trackId, available: false, muted: false, solo: false, volume: 0.8, pan: 0 },
    ];
    applyTrackControls();
  }

  function removeTrack(trackId: string) {
    pause();
    elements.delete(trackId);
    lastCorrection.delete(trackId);
    controls.value = controls.value.filter((control) => control.id !== trackId);
    applyTrackControls();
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

  function setPan(trackId: string, value: number) {
    const control = getControl(trackId);
    if (!control || !Number.isFinite(value)) return;
    control.pan = clamp(value, -1, 1);
  }

  function setMasterVolume(value: number) {
    if (!Number.isFinite(value)) return;
    masterVolume.value = clamp(value, 0, 1);
    applyTrackControls();
  }

  return {
    controls,
    currentTime,
    duration,
    isPlaying,
    masterVolume,
    error,
    configure,
    addTrack,
    removeTrack,
    getControl,
    setAudioElement,
    setTrackAvailable,
    setDuration,
    updateFromTrack,
    seek,
    clockTime,
    play,
    pause,
    toggleMute,
    toggleSolo,
    setVolume,
    setPan,
    setMasterVolume,
  };
}
