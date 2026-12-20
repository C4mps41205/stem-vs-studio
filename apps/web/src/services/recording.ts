export type InputDevice = {
  deviceId: string;
  label: string;
};

export type RecordingErrorCode =
  "unsupported" | "permission_denied" | "device_not_found" | "device_busy" | "capture_failed";

export class RecordingError extends Error {
  code: RecordingErrorCode;

  constructor(code: RecordingErrorCode, message: string) {
    super(message);
    this.name = "RecordingError";
    this.code = code;
  }
}

export type InputLevel = {
  rms: number;
  peak: number;
  clipping: boolean;
};

export type CaptureResult = {
  blob: Blob;
  durationMs: number;
  sampleRate: number;
  /** AudioContext time when the capture began; the UI derives `startOffsetMs` from the playhead. */
  startContextTimeSeconds: number;
};

export type RecorderOptions = {
  /** Hard cap; capture finalizes automatically when reached (default 10 min). */
  maxDurationMs?: number;
  bufferSize?: number;
  /** Stop the microphone tracks when the take ends (default true). */
  stopTracksOnStop?: boolean;
  /** Called only when the capture stopped because of `maxDurationMs`. */
  onAutoStop?: (result: CaptureResult) => void;
};

export type Recorder = {
  start(stream: MediaStream, onLevel?: (level: InputLevel) => void): Promise<void>;
  stop(): Promise<CaptureResult>;
  cancel(): void;
  isRecording(): boolean;
};

const DEFAULT_MAX_DURATION_MS = 10 * 60_000;
const DEFAULT_BUFFER_SIZE = 4096;
const MIN_BUFFER_SIZE = 256;
const MAX_BUFFER_SIZE = 16384;
const CLIPPING_THRESHOLD = 0.99;

function mediaDevices(): MediaDevices | null {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return null;
  return navigator.mediaDevices;
}

export async function listInputDevices(): Promise<InputDevice[]> {
  const devices = mediaDevices();
  if (!devices || typeof devices.enumerateDevices !== "function") {
    throw new RecordingError("unsupported", "Audio input is not available in this browser.");
  }
  let all: MediaDeviceInfo[];
  try {
    all = await devices.enumerateDevices();
  } catch {
    throw new RecordingError("capture_failed", "Audio input devices could not be listed.");
  }
  return all
    .filter((device) => device.kind === "audioinput")
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label || `Microphone ${index + 1}`,
    }));
}

export async function requestMicrophone(deviceId?: string): Promise<MediaStream> {
  const devices = mediaDevices();
  if (!devices || typeof devices.getUserMedia !== "function") {
    throw new RecordingError(
      "unsupported",
      "Microphone access requires a secure context and a supported browser."
    );
  }
  try {
    return await devices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        // Raw input: no browser processing on the recorded take.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new RecordingError("permission_denied", "Microphone permission was denied.");
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      throw new RecordingError("device_not_found", "No microphone was found.");
    }
    if (name === "NotReadableError" || name === "AbortError") {
      throw new RecordingError("device_busy", "The microphone is in use by another application.");
    }
    throw new RecordingError("capture_failed", "The microphone could not be opened.");
  }
}

function writeString(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function toInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return Math.trunc(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
}

/** Encodes Float32 PCM channels as a 16-bit PCM WAV blob. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RecordingError("capture_failed", "Invalid sample rate.");
  }
  if (channels.length === 0 || channels[0].length === 0) {
    throw new RecordingError("capture_failed", "No audio was captured.");
  }
  const length = channels[0].length;
  if (channels.some((channel) => channel.length !== length)) {
    throw new RecordingError("capture_failed", "Audio channels must have the same length.");
  }
  const channelCount = channels.length;
  const bytesPerSample = 2;
  const dataSize = length * channelCount * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * bytesPerSample, true);
  view.setUint16(32, channelCount * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let index = 0; index < length; index += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      view.setInt16(offset, toInt16(channels[channel][index]), true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** Waits `beats` clicks before the capture starts. */
export function countIn(
  beats: number,
  bpm: number,
  onBeat?: (beat: number) => void
): Promise<void> {
  const totalBeats = Math.max(0, Math.floor(beats));
  if (totalBeats === 0) return Promise.resolve();
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  const beatMs = 60_000 / safeBpm;
  return new Promise((resolve) => {
    for (let beat = 0; beat < totalBeats; beat += 1) {
      setTimeout(() => onBeat?.(beat + 1), beat * beatMs);
    }
    setTimeout(resolve, totalBeats * beatMs);
  });
}

function normalizeBufferSize(value: number | undefined): number {
  const candidate = value ?? DEFAULT_BUFFER_SIZE;
  const valid =
    Number.isInteger(candidate) &&
    candidate >= MIN_BUFFER_SIZE &&
    candidate <= MAX_BUFFER_SIZE &&
    (candidate & (candidate - 1)) === 0;
  return valid ? candidate : DEFAULT_BUFFER_SIZE;
}

export function createRecorder(options: RecorderOptions = {}): Recorder {
  const maxDurationMs =
    typeof options.maxDurationMs === "number" &&
    Number.isFinite(options.maxDurationMs) &&
    options.maxDurationMs > 0
      ? options.maxDurationMs
      : DEFAULT_MAX_DURATION_MS;
  const stopTracksOnStop = options.stopTracksOnStop ?? true;

  let context: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let stream: MediaStream | null = null;
  // Growable mono buffer: one copy instead of a chunk list plus a merged copy.
  let samples = new Float32Array(0);
  let sampleCount = 0;
  let sampleRate = 44100;
  let recording = false;
  let startGeneration = 0;
  let startContextTimeSeconds = 0;
  let finalResult: CaptureResult | null = null;
  let levelListener: ((level: InputLevel) => void) | null = null;

  function teardown() {
    if (processor) {
      processor.onaudioprocess = null;
      processor.disconnect();
      processor = null;
    }
    if (source) {
      source.disconnect();
      source = null;
    }
    if (silentGain) {
      silentGain.disconnect();
      silentGain = null;
    }
    if (stream) {
      if (stopTracksOnStop) {
        for (const track of stream.getTracks()) track.stop();
      }
      stream = null;
    }
    if (context) {
      void context.close().catch(() => undefined);
      context = null;
    }
    levelListener = null;
  }

  function append(channel: Float32Array) {
    if (sampleCount + channel.length > samples.length) {
      const capacity = Math.max(samples.length * 2, sampleCount + channel.length, 4096);
      const grown = new Float32Array(capacity);
      grown.set(samples.subarray(0, sampleCount));
      samples = grown;
    }
    samples.set(channel, sampleCount);
    sampleCount += channel.length;
  }

  function buildResult(): CaptureResult {
    const captured = samples.subarray(0, sampleCount);
    const durationMs = Math.round((sampleCount / sampleRate) * 1000);
    const result: CaptureResult = {
      blob: encodeWav([captured], sampleRate),
      durationMs,
      sampleRate,
      startContextTimeSeconds,
    };
    samples = new Float32Array(0);
    sampleCount = 0;
    return result;
  }

  function finalizeAuto() {
    if (!recording) return;
    recording = false;
    const result = (() => {
      try {
        return buildResult();
      } finally {
        teardown();
      }
    })();
    finalResult = result;
    options.onAutoStop?.(result);
  }

  function handleProcess(event: AudioProcessingEvent) {
    if (!recording) return;
    const channel = event.inputBuffer.getChannelData(0);
    append(channel);
    if (levelListener) {
      let sum = 0;
      let peak = 0;
      for (let index = 0; index < channel.length; index += 1) {
        const value = channel[index];
        sum += value * value;
        const magnitude = Math.abs(value);
        if (magnitude > peak) peak = magnitude;
      }
      levelListener({
        rms: Math.sqrt(sum / Math.max(1, channel.length)),
        peak,
        clipping: peak >= CLIPPING_THRESHOLD,
      });
    }
    if ((sampleCount / sampleRate) * 1000 >= maxDurationMs) finalizeAuto();
  }

  async function start(input: MediaStream, onLevel?: (level: InputLevel) => void): Promise<void> {
    if (recording) {
      throw new RecordingError("capture_failed", "A recording is already in progress.");
    }
    if (typeof AudioContext === "undefined") {
      throw new RecordingError("unsupported", "Audio capture is not supported in this browser.");
    }
    let ctx: AudioContext;
    try {
      ctx = new AudioContext();
    } catch {
      throw new RecordingError("unsupported", "Audio capture is not supported in this browser.");
    }
    const generation = ++startGeneration;
    try {
      await ctx.resume();
      if (generation !== startGeneration) {
        throw new RecordingError("capture_failed", "The recording was canceled before it started.");
      }
      const inputSource = ctx.createMediaStreamSource(input);
      const inputProcessor = ctx.createScriptProcessor(
        normalizeBufferSize(options.bufferSize),
        1,
        1
      );
      // A zero-gain path keeps the processor pulling without monitoring the mic.
      const gain = ctx.createGain();
      gain.gain.value = 0;
      inputProcessor.onaudioprocess = handleProcess;
      inputSource.connect(inputProcessor);
      inputProcessor.connect(gain);
      gain.connect(ctx.destination);

      context = ctx;
      source = inputSource;
      processor = inputProcessor;
      silentGain = gain;
      stream = input;
      levelListener = onLevel ?? null;
      sampleRate = ctx.sampleRate;
      startContextTimeSeconds = ctx.currentTime;
      samples = new Float32Array(0);
      sampleCount = 0;
      finalResult = null;
      recording = true;
    } catch (error) {
      void ctx.close().catch(() => undefined);
      if (stopTracksOnStop) {
        for (const track of input.getTracks()) track.stop();
      }
      if (error instanceof RecordingError) throw error;
      throw new RecordingError("capture_failed", "The audio input could not be opened.");
    }
  }

  async function stop(): Promise<CaptureResult> {
    if (!recording) {
      if (finalResult) return finalResult;
      throw new RecordingError("capture_failed", "No recording is in progress.");
    }
    recording = false;
    try {
      if (sampleCount === 0) {
        throw new RecordingError("capture_failed", "No audio was captured.");
      }
      const result = buildResult();
      finalResult = result;
      return result;
    } finally {
      teardown();
    }
  }

  function cancel() {
    // Invalidates an in-flight start(): its cleanup runs when resume() settles.
    startGeneration += 1;
    if (!recording) {
      finalResult = null;
      return;
    }
    recording = false;
    samples = new Float32Array(0);
    sampleCount = 0;
    finalResult = null;
    teardown();
  }

  return {
    start,
    stop,
    cancel,
    isRecording: () => recording,
  };
}
