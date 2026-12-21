export type MetronomeConfig = {
  bpm: number;
  beatsPerBar: number;
  volume: number;
  muted: boolean;
  beatOffsetMs?: number;
  /**
   * Delay applied to every click so it follows the latency-compensated music
   * (the pitch-shift worklet buffers audio before it is audible).
   */
  latencySeconds?: number;
};

const SCHEDULE_AHEAD_SECONDS = 0.12;

/**
 * Converts a beat position (in song time) to the AudioContext time at which the
 * click should sound. `latencySeconds` delays the click so it lines up with the
 * audible, pitch-shifted music instead of the media element clock.
 */
export function beatScheduleTime(
  beatSongTime: number,
  anchorSongTime: number,
  anchorContextTime: number,
  latencySeconds = 0
): number {
  const latency = Number.isFinite(latencySeconds) && latencySeconds > 0 ? latencySeconds : 0;
  return anchorContextTime + (beatSongTime - anchorSongTime) + latency;
}

export function firstBeatIndexAtOrAfter(
  songTime: number,
  beatOffsetSeconds: number,
  beatSeconds: number
): number {
  return Math.max(0, Math.ceil((songTime - beatOffsetSeconds) / beatSeconds));
}

export function createMetronome() {
  let context: AudioContext | null = null;
  let frame: number | null = null;
  let nextBeat = 0;
  let anchorContextTime = 0;
  let anchorSongTime = 0;
  let readSongTime: (() => number) | null = null;
  let readConfig: (() => MetronomeConfig) | null = null;

  function ensureContext(): AudioContext | null {
    if (typeof AudioContext === "undefined") return null;
    if (!context) {
      try {
        context = new AudioContext();
      } catch {
        return null;
      }
    }
    return context;
  }

  function scheduleClick(at: number, accent: boolean, volume: number) {
    if (!context || volume <= 0) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = accent ? 1760 : 1100;
    const peak = Math.max(0.04, Math.min(1, volume)) * (accent ? 0.5 : 0.3);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.09);
  }

  function tick() {
    if (!context || !readSongTime || !readConfig) return;
    const config = readConfig();
    const beatSeconds = 60 / Math.max(1, config.bpm);
    const beatOffsetSeconds = (config.beatOffsetMs ?? 0) / 1000;
    const horizon = context.currentTime + SCHEDULE_AHEAD_SECONDS;
    for (let guard = 0; guard < 64; guard += 1) {
      const beatSongTime = beatOffsetSeconds + nextBeat * beatSeconds;
      const scheduledTime = beatScheduleTime(
        beatSongTime,
        anchorSongTime,
        anchorContextTime,
        config.latencySeconds
      );
      if (scheduledTime > horizon) break;
      if (scheduledTime >= context.currentTime - 0.05) {
        const beatsPerBar = Math.max(1, config.beatsPerBar);
        const accent = ((nextBeat % beatsPerBar) + beatsPerBar) % beatsPerBar === 0;
        if (!config.muted)
          scheduleClick(Math.max(scheduledTime, context.currentTime), accent, config.volume);
      }
      nextBeat += 1;
    }
  }

  function resetAnchor(songTime: number, config: MetronomeConfig) {
    if (!context) return;
    anchorContextTime = context.currentTime;
    anchorSongTime = songTime;
    const beatSeconds = 60 / Math.max(1, config.bpm);
    const beatOffsetSeconds = (config.beatOffsetMs ?? 0) / 1000;
    nextBeat = firstBeatIndexAtOrAfter(songTime, beatOffsetSeconds, beatSeconds);
  }

  function scheduleLoop() {
    tick();
    frame =
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(scheduleLoop) : null;
  }

  function start(songTime: number, songClock: () => number, config: () => MetronomeConfig) {
    const ctx = ensureContext();
    if (!ctx) return;
    void ctx.resume();
    readSongTime = songClock;
    readConfig = config;
    resetAnchor(songTime, config());
    if (frame != null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    frame = null;
    scheduleLoop();
  }

  function stop() {
    if (frame != null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    frame = null;
    readSongTime = null;
    readConfig = null;
  }

  function resync(songTime: number) {
    const config = readConfig?.();
    if (frame == null || !config) return;
    resetAnchor(songTime, config);
  }

  return { start, stop, resync };
}
