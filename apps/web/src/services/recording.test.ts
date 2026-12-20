// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countIn,
  createRecorder,
  encodeWav,
  listInputDevices,
  RecordingError,
  requestMicrophone,
  type InputLevel,
} from "./recording";

type FakeProcessor = {
  onaudioprocess: ((event: unknown) => void) | null;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};

function createFakeAudioContext(sampleRate = 48000) {
  const processors: FakeProcessor[] = [];
  const context = {
    sampleRate,
    currentTime: 0,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    createGain: vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })),
    createScriptProcessor: vi.fn(() => {
      const processor: FakeProcessor = {
        onaudioprocess: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      processors.push(processor);
      return processor;
    }),
  };
  return { context, processors };
}

function installFakeAudioContext(sampleRate = 48000) {
  const fake = createFakeAudioContext(sampleRate);
  vi.stubGlobal("AudioContext", function () {
    return fake.context;
  });
  return fake;
}

function fakeStream() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  return { stream, track };
}

function emitBlock(processor: FakeProcessor, samples: number[]) {
  const data = new Float32Array(samples);
  processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
}

async function readBlob(blob: Blob): Promise<DataView> {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  return new DataView(buffer);
}

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, "mediaDevices", { value, configurable: true });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("encodeWav", () => {
  it("writes a valid 16-bit PCM header", async () => {
    const blob = encodeWav([new Float32Array([0, 0.5, -0.5, 1])], 44100);

    expect(blob.type).toBe("audio/wav");
    expect(blob.size).toBe(44 + 4 * 2);
    const view = await readBlob(blob);
    const text = (offset: number, length: number) =>
      String.fromCharCode(...Array.from({ length }, (_, index) => view.getUint8(offset + index)));
    expect(text(0, 4)).toBe("RIFF");
    expect(text(8, 4)).toBe("WAVE");
    expect(text(12, 4)).toBe("fmt ");
    expect(text(36, 4)).toBe("data");
    expect(view.getUint32(4, true)).toBe(36 + 8);
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint32(28, true)).toBe(44100 * 2);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(Math.trunc(0.5 * 0x7fff));
    expect(view.getInt16(48, true)).toBe(-0.5 * 0x8000);
    expect(view.getInt16(50, true)).toBe(0x7fff);
  });

  it("clamps samples outside -1..1", async () => {
    const view = await readBlob(encodeWav([new Float32Array([2, -2])], 8000));

    expect(view.getInt16(44, true)).toBe(0x7fff);
    expect(view.getInt16(46, true)).toBe(-0x8000);
  });

  it("interleaves stereo channels", async () => {
    const view = await readBlob(
      encodeWav([new Float32Array([1, 0]), new Float32Array([0, 1])], 48000)
    );

    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getInt16(44, true)).toBe(0x7fff);
    expect(view.getInt16(46, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(0);
    expect(view.getInt16(50, true)).toBe(0x7fff);
  });

  it("rejects empty captures, invalid rates and mismatched channels", () => {
    expect(() => encodeWav([], 44100)).toThrow(RecordingError);
    expect(() => encodeWav([new Float32Array([])], 44100)).toThrow(RecordingError);
    expect(() => encodeWav([new Float32Array([0])], 0)).toThrow(RecordingError);
    expect(() => encodeWav([new Float32Array([0]), new Float32Array([0, 1])], 44100)).toThrow(
      RecordingError
    );
  });
});

describe("countIn", () => {
  it("emits one beat per interval and resolves at the end", async () => {
    vi.useFakeTimers();
    const beats: number[] = [];
    const done = countIn(3, 120, (beat) => beats.push(beat));

    await vi.advanceTimersByTimeAsync(1);
    expect(beats).toEqual([1]);

    await vi.advanceTimersByTimeAsync(499);
    expect(beats).toEqual([1, 2]);

    await vi.advanceTimersByTimeAsync(500);
    expect(beats).toEqual([1, 2, 3]);

    await vi.advanceTimersByTimeAsync(500);
    await expect(done).resolves.toBeUndefined();
  });

  it("resolves immediately for zero beats", async () => {
    await expect(countIn(0, 120)).resolves.toBeUndefined();
  });

  it("falls back to 120 bpm for invalid tempos", async () => {
    vi.useFakeTimers();
    const beats: number[] = [];
    const done = countIn(1, Number.NaN, (beat) => beats.push(beat));

    await vi.advanceTimersByTimeAsync(501);
    expect(beats).toEqual([1]);
    await expect(done).resolves.toBeUndefined();
  });
});

describe("listInputDevices", () => {
  it("filters audio inputs and falls back to a numbered label", async () => {
    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: "audioinput", deviceId: "mic-1", label: "USB Mic" },
      { kind: "videoinput", deviceId: "cam", label: "Camera" },
      { kind: "audioinput", deviceId: "mic-2", label: "" },
    ]);
    setMediaDevices({ enumerateDevices });

    await expect(listInputDevices()).resolves.toEqual([
      { deviceId: "mic-1", label: "USB Mic" },
      { deviceId: "mic-2", label: "Microphone 2" },
    ]);
  });

  it("maps enumerate failures to a recording error", async () => {
    setMediaDevices({ enumerateDevices: vi.fn().mockRejectedValue(new Error("boom")) });

    await expect(listInputDevices()).rejects.toMatchObject({ code: "capture_failed" });
  });

  it("throws unsupported without mediaDevices", async () => {
    await expect(listInputDevices()).rejects.toMatchObject({ code: "unsupported" });
  });
});

describe("requestMicrophone", () => {
  it("requests raw audio for the chosen device", async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    setMediaDevices({ getUserMedia });

    await expect(requestMicrophone("mic-1")).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        deviceId: { exact: "mic-1" },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  });

  it("omits the device constraint when no device is chosen", async () => {
    const getUserMedia = vi.fn().mockResolvedValue(fakeStream().stream);
    setMediaDevices({ getUserMedia });

    await requestMicrophone();

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  });

  it("maps a denied permission", async () => {
    setMediaDevices({
      getUserMedia: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" })),
    });

    await expect(requestMicrophone()).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("maps a missing device", async () => {
    setMediaDevices({
      getUserMedia: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("missing"), { name: "NotFoundError" })),
    });

    await expect(requestMicrophone()).rejects.toMatchObject({ code: "device_not_found" });
  });

  it("maps a busy device", async () => {
    setMediaDevices({
      getUserMedia: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("busy"), { name: "NotReadableError" })),
    });

    await expect(requestMicrophone()).rejects.toMatchObject({ code: "device_busy" });
  });

  it("throws unsupported without mediaDevices", async () => {
    await expect(requestMicrophone()).rejects.toMatchObject({ code: "unsupported" });
  });
});

describe("createRecorder", () => {
  it("rejects unsupported browsers without AudioContext", async () => {
    const recorder = createRecorder();

    await expect(recorder.start(fakeStream().stream)).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("captures samples, reports levels and returns a WAV", async () => {
    const fake = installFakeAudioContext();
    const { stream, track } = fakeStream();
    const levels: InputLevel[] = [];
    const recorder = createRecorder();

    await recorder.start(stream, (level) => levels.push(level));
    emitBlock(fake.processors[0], [0, 0.5, -0.5, 0]);

    const result = await recorder.stop();
    expect(result.sampleRate).toBe(48000);
    expect(result.startContextTimeSeconds).toBe(0);
    expect(result.blob.type).toBe("audio/wav");
    expect(result.blob.size).toBe(44 + 4 * 2);
    const view = await readBlob(result.blob);
    expect(view.getInt16(46, true)).toBe(Math.trunc(0.5 * 0x7fff));
    expect(levels).toHaveLength(1);
    expect(levels[0].peak).toBeCloseTo(0.5, 5);
    expect(levels[0].rms).toBeCloseTo(Math.sqrt(0.125), 5);
    expect(levels[0].clipping).toBe(false);
    expect(track.stop).toHaveBeenCalled();
    expect(fake.context.close).toHaveBeenCalled();
  });

  it("merges multiple blocks in order", async () => {
    const fake = installFakeAudioContext();
    const recorder = createRecorder();

    await recorder.start(fakeStream().stream);
    emitBlock(fake.processors[0], [0.25, -0.25]);
    emitBlock(fake.processors[0], [0.5, -0.5]);

    const view = await readBlob((await recorder.stop()).blob);
    expect(view.getInt16(44, true)).toBe(Math.trunc(0.25 * 0x7fff));
    expect(view.getInt16(46, true)).toBe(-0.25 * 0x8000);
    expect(view.getInt16(48, true)).toBe(Math.trunc(0.5 * 0x7fff));
    expect(view.getInt16(50, true)).toBe(-0.5 * 0x8000);
  });

  it("flags clipping", async () => {
    const fake = installFakeAudioContext();
    const levels: InputLevel[] = [];
    const recorder = createRecorder();

    await recorder.start(fakeStream().stream, (level) => levels.push(level));
    emitBlock(fake.processors[0], [1, 0.2]);

    expect(levels[0].clipping).toBe(true);
    recorder.cancel();
  });

  it("keeps the monitor gain at zero and normalizes invalid buffer sizes", async () => {
    const fake = installFakeAudioContext();
    const recorder = createRecorder({ bufferSize: 4 });

    await recorder.start(fakeStream().stream);

    expect(fake.context.createScriptProcessor).toHaveBeenCalledWith(4096, 1, 1);
    const gain = fake.context.createGain.mock.results[0].value;
    expect(gain.gain.value).toBe(0);
    recorder.cancel();
  });

  it("accepts a valid power-of-two buffer size", async () => {
    const fake = installFakeAudioContext();
    const recorder = createRecorder({ bufferSize: 512 });

    await recorder.start(fakeStream().stream);

    expect(fake.context.createScriptProcessor).toHaveBeenCalledWith(512, 1, 1);
    recorder.cancel();
  });

  it("rejects a second start while recording", async () => {
    installFakeAudioContext();
    const recorder = createRecorder();
    await recorder.start(fakeStream().stream);

    await expect(recorder.start(fakeStream().stream)).rejects.toMatchObject({
      code: "capture_failed",
    });
    recorder.cancel();
  });

  it("auto-finalizes at the maximum duration only", async () => {
    const fake = installFakeAudioContext(1000);
    const onAutoStop = vi.fn();
    const recorder = createRecorder({ maxDurationMs: 2, onAutoStop });

    await recorder.start(fakeStream().stream);
    emitBlock(fake.processors[0], [0.1]);
    expect(recorder.isRecording()).toBe(true);
    emitBlock(fake.processors[0], [0.2]);

    expect(recorder.isRecording()).toBe(false);
    expect(onAutoStop).toHaveBeenCalledTimes(1);
    const result = await recorder.stop();
    expect(result.durationMs).toBe(2);
    recorder.cancel();
    await expect(recorder.stop()).rejects.toMatchObject({ code: "capture_failed" });
  });

  it("does not call onAutoStop on a manual stop", async () => {
    const fake = installFakeAudioContext();
    const onAutoStop = vi.fn();
    const recorder = createRecorder({ onAutoStop });

    await recorder.start(fakeStream().stream);
    emitBlock(fake.processors[0], [0.1]);
    await recorder.stop();

    expect(onAutoStop).not.toHaveBeenCalled();
  });

  it("stops the mic and rejects when nothing was captured", async () => {
    const fake = installFakeAudioContext();
    const { stream, track } = fakeStream();
    const recorder = createRecorder();

    await recorder.start(stream);

    await expect(recorder.stop()).rejects.toMatchObject({ code: "capture_failed" });
    expect(track.stop).toHaveBeenCalled();
    expect(fake.context.close).toHaveBeenCalled();
    expect(recorder.isRecording()).toBe(false);
  });

  it("keeps the stream when stopTracksOnStop is false", async () => {
    installFakeAudioContext();
    const { stream, track } = fakeStream();
    const recorder = createRecorder({ stopTracksOnStop: false });

    await recorder.start(stream);
    recorder.cancel();

    expect(track.stop).not.toHaveBeenCalled();
  });

  it("cancel discards the capture and releases the microphone", async () => {
    const fake = installFakeAudioContext();
    const { stream, track } = fakeStream();
    const recorder = createRecorder();

    await recorder.start(stream);
    recorder.cancel();

    expect(recorder.isRecording()).toBe(false);
    expect(track.stop).toHaveBeenCalled();
    expect(fake.context.close).toHaveBeenCalled();
  });

  it("cancel during start releases the mic once resume settles", async () => {
    const fake = installFakeAudioContext();
    let resolveResume!: () => void;
    fake.context.resume.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveResume = resolve;
      })
    );
    const { stream, track } = fakeStream();
    const recorder = createRecorder();

    const started = recorder.start(stream);
    recorder.cancel();
    resolveResume();

    await expect(started).rejects.toMatchObject({ code: "capture_failed" });
    expect(track.stop).toHaveBeenCalled();
    expect(fake.context.close).toHaveBeenCalled();
    expect(recorder.isRecording()).toBe(false);
  });

  it("cleans up when the audio graph cannot be built", async () => {
    const fake = installFakeAudioContext();
    fake.context.createMediaStreamSource.mockImplementation(() => {
      throw new Error("no audio track");
    });
    const { stream, track } = fakeStream();
    const recorder = createRecorder();

    await expect(recorder.start(stream)).rejects.toMatchObject({ code: "capture_failed" });
    expect(track.stop).toHaveBeenCalled();
    expect(fake.context.close).toHaveBeenCalled();
  });

  it("rejects stop without a recording", async () => {
    await expect(createRecorder().stop()).rejects.toMatchObject({ code: "capture_failed" });
  });
});
