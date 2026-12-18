export type MetronomeConfig = {
  bpm: number;
  beatsPerBar: number;
  volume: number;
  muted: boolean;
};

const SCHEDULE_AHEAD_SECONDS = 0.12;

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
    if (!context) context = new AudioContext();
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
    const horizon = context.currentTime + SCHEDULE_AHEAD_SECONDS;
    for (let guard = 0; guard < 64; guard += 1) {
      const beatSongTime = nextBeat * beatSeconds;
      const scheduledTime = anchorContextTime + (beatSongTime - anchorSongTime);
      if (scheduledTime > horizon) break;
      if (scheduledTime >= context.currentTime - 0.05) {
        const accent = nextBeat % Math.max(1, config.beatsPerBar) === 0;
        if (!config.muted) scheduleClick(Math.max(scheduledTime, context.currentTime), accent, config.volume);
      }
      nextBeat += 1;
    }
  }

  function resetAnchor(songTime: number, bpm: number) {
    if (!context) return;
    anchorContextTime = context.currentTime;
    anchorSongTime = songTime;
    const beatSeconds = 60 / Math.max(1, bpm);
    nextBeat = Math.ceil(songTime / beatSeconds);
  }

  function scheduleLoop() {
    tick();
    frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(scheduleLoop) : null;
  }

  function start(songTime: number, songClock: () => number, config: () => MetronomeConfig) {
    const ctx = ensureContext();
    if (!ctx) return;
    void ctx.resume();
    readSongTime = songClock;
    readConfig = config;
    resetAnchor(songTime, config().bpm);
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
    resetAnchor(songTime, config.bpm);
  }

  return { start, stop, resync };
}
