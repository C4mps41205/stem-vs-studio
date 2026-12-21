import { markRaw, nextTick, ref, type Ref } from "vue";
import { ApiError, errorMessage } from "../services/api";
import { downloadAudioFile, getFileMediaUrl, getFileWaveform } from "../services/audio-media";
import { createSynchronizedPlayback } from "../services/audio-playback";
import {
  detectChords,
  MAX_CHORD_DETECTION_BYTES,
  type ChordSegment,
} from "../services/chord-detection";
import { detectKey, MAX_KEY_DETECTION_BYTES, type DetectedKey } from "../services/key-detection";
import type { WorkspaceTrack } from "../services/workspace";

type Playback = ReturnType<typeof createSynchronizedPlayback>;

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function preloadAudio(
  url: string,
  signal: AbortSignal
): Promise<{ url: string; blob: Blob | null }> {
  if (typeof fetch !== "function" || typeof URL.createObjectURL !== "function")
    return { url, blob: null };
  const response = await fetch(url, { credentials: "omit", signal });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      "audio_preload_failed",
      `Storage could not download this audio file (HTTP ${response.status}).`
    );
  }
  const blob = await response.blob();
  return { url: URL.createObjectURL(blob), blob };
}

export function useWorkspaceMedia(options: {
  playback: Playback;
  originalKey: Ref<string | null>;
  request: () => { controller: AbortController | null; version: number };
}) {
  const { playback, originalKey, request } = options;
  const objectUrls = new Map<string, string>();
  const downloadingTrackId = ref<string | null>(null);
  const canRedetectKey = ref(false);
  const keyDetectionBusy = ref(false);
  const keyDetectionError = ref("");
  const canDetectChords = ref(false);
  const chordDetectionBusy = ref(false);
  const chordDetectionError = ref("");
  const chordDetectionNotice = ref("");
  const chordSegments = ref<ChordSegment[]>([]);
  let sourceAudioBlob: Blob | null = null;
  let sourceAudioBlobVersion = 0;
  let chordDetectionVersion = 0;

  function releaseObjectUrl(trackId: string) {
    const url = objectUrls.get(trackId);
    if (url) {
      URL.revokeObjectURL(url);
      objectUrls.delete(trackId);
    }
  }

  function releaseAllObjectUrls() {
    for (const url of objectUrls.values()) URL.revokeObjectURL(url);
    objectUrls.clear();
    sourceAudioBlob = null;
    canRedetectKey.value = false;
    keyDetectionBusy.value = false;
    keyDetectionError.value = "";
    canDetectChords.value = false;
    chordDetectionBusy.value = false;
    chordDetectionError.value = "";
    chordDetectionNotice.value = "";
    chordSegments.value = [];
    chordDetectionVersion += 1;
  }

  async function detectOriginalKey(
    blob: Blob,
    version: number,
    replaceExisting = false
  ): Promise<DetectedKey | null> {
    // Only the leading, size-capped portion is analysed; detectKey also caps the buffer.
    const input =
      blob.size > MAX_KEY_DETECTION_BYTES ? blob.slice(0, MAX_KEY_DETECTION_BYTES) : blob;
    const audioData = await input.arrayBuffer().catch(() => null);
    if (!audioData || version !== request().version) return null;
    const result = await detectKey(audioData);
    if (version !== request().version) return null;
    // Initial detection preserves saved keys; explicit re-detection replaces them.
    if (result.confidence > 0 && (replaceExisting || !originalKey.value))
      originalKey.value = result.key;
    return result;
  }

  async function redetectOriginalKey() {
    const blob = sourceAudioBlob;
    const version = sourceAudioBlobVersion;
    if (!blob) return;
    keyDetectionError.value = "";
    keyDetectionBusy.value = true;
    try {
      const result = await detectOriginalKey(blob, version, true);
      if (version !== request().version) return;
      if (!result || result.confidence <= 0) {
        keyDetectionError.value = "The key could not be detected from this audio.";
      }
    } finally {
      if (version === request().version) keyDetectionBusy.value = false;
    }
  }

  async function detectSourceChords(blob: Blob, version: number): Promise<void> {
    const analysisVersion = ++chordDetectionVersion;
    chordDetectionBusy.value = true;
    chordDetectionError.value = "";
    chordDetectionNotice.value = "";
    chordSegments.value = [];
    try {
      const input =
        blob.size > MAX_CHORD_DETECTION_BYTES ? blob.slice(0, MAX_CHORD_DETECTION_BYTES) : blob;
      const audioData = await input.arrayBuffer().catch(() => null);
      if (version !== request().version || analysisVersion !== chordDetectionVersion) return;
      if (!audioData) {
        chordDetectionError.value = "Chords could not be analyzed from this audio.";
        return;
      }
      const chords = await detectChords(audioData);
      if (version !== request().version || analysisVersion !== chordDetectionVersion) return;
      chordSegments.value = chords;
      if (chords.length === 0) {
        chordDetectionNotice.value = "No chords could be detected from this audio.";
      }
    } catch {
      if (version === request().version && analysisVersion === chordDetectionVersion) {
        chordDetectionError.value = "Chords could not be analyzed from this audio.";
      }
    } finally {
      if (analysisVersion === chordDetectionVersion) chordDetectionBusy.value = false;
    }
  }

  function redetectChords() {
    const blob = sourceAudioBlob;
    if (!blob) return;
    void detectSourceChords(blob, sourceAudioBlobVersion);
  }

  async function loadTrackMedia(track: WorkspaceTrack, signal: AbortSignal, version: number) {
    if (!track.fileId) return;
    const fileId = track.fileId;
    track.mediaState = "loading";
    track.mediaError = null;
    track.waveformState = "loading";
    track.waveformError = null;
    track.downloadError = null;
    playback.setTrackAvailable(track.id, false);

    const stillCurrent = () => !signal.aborted && version === request().version;
    const mediaTask = (async () => {
      try {
        const media = await getFileMediaUrl(fileId, signal);
        if (!stillCurrent()) return;
        const preloaded = await preloadAudio(media.url, signal);
        const playableUrl = preloaded.url;
        if (!stillCurrent()) {
          if (playableUrl !== media.url) URL.revokeObjectURL(playableUrl);
          return;
        }
        if (playableUrl !== media.url) {
          releaseObjectUrl(track.id);
          objectUrls.set(track.id, playableUrl);
        }
        track.mediaUrl = playableUrl;
        if (track.kind === "source" && preloaded.blob) {
          sourceAudioBlob = preloaded.blob;
          sourceAudioBlobVersion = version;
          canRedetectKey.value = true;
          canDetectChords.value = true;
          const sourceBlob = preloaded.blob;
          // Run one analysis at a time: both decode the same source and would
          // otherwise double peak memory/CPU on long files.
          void (async () => {
            await detectOriginalKey(sourceBlob, version);
            await detectSourceChords(sourceBlob, version);
          })();
        }
      } catch (caught) {
        if (!stillCurrent() || isAbortError(caught)) return;
        track.mediaState =
          caught instanceof ApiError && caught.status === 404 ? "unavailable" : "error";
        track.mediaError = errorMessage(caught, "Audio could not be loaded.");
        playback.setTrackAvailable(track.id, false);
      }
    })();
    const waveformTask = getFileWaveform(fileId, signal).then(
      (waveform) => {
        if (!stillCurrent()) return;
        track.waveform = markRaw(waveform);
        track.waveformState = "ready";
      },
      (caught: unknown) => {
        if (!stillCurrent() || isAbortError(caught)) return;
        track.waveformState =
          caught instanceof ApiError && caught.status === 404 ? "unavailable" : "error";
        track.waveformError = errorMessage(caught, "Waveform data could not be loaded.");
      }
    );

    await Promise.all([mediaTask, waveformTask]);
  }

  async function loadTracksWithConcurrency(
    tracks: WorkspaceTrack[],
    signal: AbortSignal,
    version: number
  ) {
    let index = 0;
    const worker = async () => {
      while (index < tracks.length) {
        if (signal.aborted || version !== request().version) return;
        const track = tracks[index];
        index += 1;
        await loadTrackMedia(track, signal, version);
      }
    };
    await Promise.all([worker(), worker()]);
  }

  async function retryTrack(track: WorkspaceTrack) {
    const { controller, version } = request();
    if (!controller || !track.fileId) return;
    track.mediaUrl = null;
    await nextTick();
    await loadTrackMedia(track, controller.signal, version);
  }

  async function downloadTrack(track: WorkspaceTrack) {
    if (!track.fileId || downloadingTrackId.value) return;
    downloadingTrackId.value = track.id;
    track.downloadError = null;
    try {
      await downloadAudioFile(track.fileId, `${track.name.toLowerCase().replaceAll(" ", "-")}.wav`);
    } catch (caught) {
      track.downloadError = errorMessage(caught, "The stem could not be downloaded.");
    } finally {
      downloadingTrackId.value = null;
    }
  }

  return {
    downloadingTrackId,
    canRedetectKey,
    keyDetectionBusy,
    keyDetectionError,
    canDetectChords,
    chordDetectionBusy,
    chordDetectionError,
    chordDetectionNotice,
    chordSegments,
    redetectChords,
    releaseObjectUrl,
    releaseAllObjectUrls,
    loadTrackMedia,
    loadTracksWithConcurrency,
    retryTrack,
    downloadTrack,
    redetectOriginalKey,
  };
}
