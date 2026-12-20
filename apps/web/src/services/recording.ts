export type InputDevice = {
  deviceId: string;
  label: string;
};

export type RecordingErrorCode =
  | "unsupported"
  | "permission_denied"
  | "device_not_found"
  | "device_busy"
  | "capture_failed"
  | "canceled";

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
};

export type RecorderOptions = {
  /** Hard cap; capture finalizes automatically when reached (default 10 min). */
  maxDurationMs?: number;
  bufferSize?: number;
  onAutoStop?: (result: CaptureResult) => void;
};

export type Recorder = {
  start(stream: MediaStream, onLevel?: (level: InputLevel) => void): void;
  stop(): Promise<CaptureResult>;
  cancel(): void;
  isRecording(): boolean;
};

const DEFAULT_MAX_DURATION_MS = 10 * 60_000;
const DEFAULT_BUFFER_SIZE = 4096;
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
  const all = await devices.enumerateDevices();
  return all
    .filter((device) => device.kind === "audioinput")
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label || `Microphone ${index + 1}`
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
        autoGainControl: false
      }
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

/** Encodes Float32 PCM channels as a 16-bit PCM WAV blob. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  if (channels.length === 0 || channels[0].length === 0) {
    throw new RecordingError("capture_failed", "No audio was captured.");
  }
  const length = channels[0].length;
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
      const sample = Math.max(-1, Math.min(1, channels[channel][index] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** Waits one bar of clicks before the capture starts. */
export function countIn(beats: number, bpm: number, onBeat?: (beat: number) => void): Promise<void> {
  const totalBeats = Math.max(0, Math.floor(beats));
  if (totalBeats === 0) return Promise.resolve();
  const beatMs = 60_000 / Math.max(1, bpm);
  return new Promise((resolve) => {
    for (let beat = 0; beat < totalBeats; beat += 1) {
      setTimeout(() => onBeat?.(beat + 1), beat * beatMs);
    }
    setTimeout(resolve, totalBeats * beatMs);
  });
}

export function createRecorder(options: RecorderOptions = {}): Recorder {
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  const bufferSize = options.bufferSize ?? DEFAULT_BUFFER_SIZE;

  let context: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let stream: MediaStream | null = null;
  let chunks: Float32Array[] = [];
  let sampleCount = 0;
  let sampleRate = 44100;
  let recording = false;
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
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    if (context) {
      void context.close().catch(() => undefined);
      context = null;
    }
    levelListener = null;
  }

  function finalize() {
    if (!recording) return;
    recording = false;
    const merged = new Float32Array(sampleCount);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const result: CaptureResult = {
      blob: encodeWav([merged], sampleRate),
      durationMs: Math.round((sampleCount / sampleRate) * 1000),
      sampleRate
    };
    chunks = [];
    sampleCount = 0;
    finalResult = result;
    teardown();
    options.onAutoStop?.(result);
  }

  function handleProcess(event: AudioProcessingEvent) {
    if (!recording) return;
    const channel = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(channel));
    sampleCount += channel.length;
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
        clipping: peak >= CLIPPING_THRESHOLD
      });
    }
    if ((sampleCount / sampleRate) * 1000 >= maxDurationMs) finalize();
  }

  function start(input: MediaStream, onLevel?: (level: InputLevel) => void) {
    if (recording) {
      throw new RecordingError("capture_failed", "A recording is already in progress.");
    }
    if (typeof AudioContext === "undefined") {
      throw new RecordingError("unsupported", "Audio capture is not supported in this browser.");
    }
    context = new AudioContext();
    void context.resume().catch(() => undefined);
    sampleRate = context.sampleRate;
    stream = input;
    levelListener = onLevel ?? null;
    chunks = [];
    sampleCount = 0;
    finalResult = null;
    source = context.createMediaStreamSource(input);
    processor = context.createScriptProcessor(bufferSize, 1, 1);
    // A zero-gain path keeps the processor pulling without monitoring the mic.
    silentGain = context.createGain();
    silentGain.gain.value = 0;
    processor.onaudioprocess = handleProcess;
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(context.destination);
    recording = true;
  }

  function stop(): Promise<CaptureResult> {
    if (!recording) {
      if (finalResult) return Promise.resolve(finalResult);
      return Promise.reject(new RecordingError("capture_failed", "No recording is in progress."));
    }
    finalize();
    return Promise.resolve(finalResult!);
  }

  function cancel() {
    if (!recording) return;
    recording = false;
    chunks = [];
    sampleCount = 0;
    finalResult = null;
    teardown();
  }

  return {
    start,
    stop,
    cancel,
    isRecording: () => recording
  };
}
