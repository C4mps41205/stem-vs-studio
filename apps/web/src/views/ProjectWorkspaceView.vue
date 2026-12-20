<script setup lang="ts">
import { computed, markRaw, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRoute } from "vue-router";
import AudioTrackRow from "../components/workspace/AudioTrackRow.vue";
import PlaybackTransport from "../components/workspace/PlaybackTransport.vue";
import RecordControls from "../components/workspace/RecordControls.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import SkeletonBlock from "../components/ui/SkeletonBlock.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import { ApiError, errorMessage } from "../services/api";
import { downloadAudioFile, getFileMediaUrl, getFileWaveform } from "../services/audio-media";
import { createSynchronizedPlayback, type TrackPlaybackControls } from "../services/audio-playback";
import { detectKey, formatKeyLabel, MAX_KEY_DETECTION_BYTES } from "../services/key-detection";
import { createMetronome } from "../services/metronome";
import {
  compensateAudibleTime,
  createPitchShift,
  MAX_SEMITONES,
  MIN_SEMITONES,
} from "../services/pitch-shift";
import {
  getProjectDetails,
  updatePlaybackPreferences,
  type ProjectDetails,
} from "../services/projects";
import {
  getSeparationJob,
  listProjectSeparationJobs,
  type SeparationJob,
} from "../services/separation";
import {
  countIn,
  createRecorder,
  listInputDevices,
  requestMicrophone,
  type InputDevice,
} from "../services/recording";
import { createRecordingSession, type RecordingState } from "../services/recording-session";
import {
  deleteRecordedTrack,
  saveRecording,
  updateRecordedTrack,
} from "../services/recorded-tracks";
import {
  createRecordedWorkspaceTrack,
  createWorkspaceTracks,
  type WorkspaceTrack,
} from "../services/workspace";

defineOptions({ name: "ProjectWorkspaceView" });

const route = useRoute();
const project = ref<ProjectDetails | null>(null);
const workspaceTracks = ref<WorkspaceTrack[]>([]);
const currentJob = ref<SeparationJob | null>(null);
const loadState = ref<"loading" | "ready" | "error">("loading");
const projectError = ref("");
const modelNotice = ref("");
const selectedTrackId = ref<string | null>(null);
const downloadingTrackId = ref<string | null>(null);
const timelineViewport = ref<HTMLElement | null>(null);
const timelineScroll = ref({ canScrollLeft: false, canScrollRight: false });
const pitchNotice = ref("");
const pitchUnavailable = ref(false);
const pitchLatency = ref(0);
const playbackSaveNotice = ref("");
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
const objectUrls = new Map<string, string>();
let metronomeTrackId: string | null = null;
let requestVersion = 0;
let requestController: AbortController | null = null;
let timelineResizeObserver: ResizeObserver | null = null;
let persistenceTimer: ReturnType<typeof setTimeout> | null = null;
let lastSavedPreferences: { originalKey: string | null; pitchOffset: number } = {
  originalKey: null,
  pitchOffset: 0,
};

const zoom = ref(1);
const loopEnabled = ref(false);
const loopStart = ref(0);
const loopEnd = ref(0);
const dragSelection = ref<{ start: number; end: number } | null>(null);
const rulerDragStart = ref<number | null>(null);
const workspaceRoot = ref<HTMLElement | null>(null);
let playheadFrame = 0;
const bpm = ref(120);
const timeSignature = ref("4/4");
const pitchOffset = ref(0);
const originalKey = ref<string | null>(null);

type GridUnit = "beats" | "seconds";
type GridMark = { fraction: number; major: boolean; label: string | null };

const GRID_UNIT_STORAGE_KEY = "svs.gridUnit";
const SNAP_STORAGE_KEY = "svs.snap";

function readStoredGridUnit(): GridUnit {
  try {
    return localStorage.getItem(GRID_UNIT_STORAGE_KEY) === "seconds" ? "seconds" : "beats";
  } catch {
    return "beats";
  }
}

function readStoredSnap(): boolean {
  try {
    return localStorage.getItem(SNAP_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

const gridUnit = ref<GridUnit>(readStoredGridUnit());
const snapEnabled = ref<boolean>(readStoredSnap());

watch(gridUnit, (value) => {
  try {
    localStorage.setItem(GRID_UNIT_STORAGE_KEY, value);
  } catch {
    /* storage unavailable */
  }
});

watch(snapEnabled, (value) => {
  try {
    localStorage.setItem(SNAP_STORAGE_KEY, String(value));
  } catch {
    /* storage unavailable */
  }
});

const isProcessing = computed(
  () =>
    currentJob.value?.status === "queued" ||
    currentJob.value?.status === "running" ||
    project.value?.status === "processing"
);
const workspaceNotice = computed(() => {
  if (isProcessing.value)
    return "Spleeter is processing this project. The original mix remains available.";
  if (currentJob.value?.status === "failed") {
    return (
      currentJob.value.errorMessage ||
      "The latest separation failed. The original mix is still available."
    );
  }
  if (!workspaceTracks.value.some((track) => track.kind === "stem")) {
    return "No stems are available yet. They will appear here after a separation succeeds.";
  }
  return "";
});

const selectedTrack = computed(
  () => workspaceTracks.value.find((track) => track.id === selectedTrackId.value) ?? null
);
const timelineWidthPx = computed(() => Math.round(864 * zoom.value));
const keyLabel = computed(() => {
  const key = originalKey.value;
  if (!key) return "C";
  // Without a working shifter the audio stays in the original key: do not claim a transpose.
  return pitchUnavailable.value ? key : formatKeyLabel(key, pitchOffset.value);
});
const loopSelection = computed(() => {
  const total = playback.duration.value;
  if (!loopEnabled.value || total <= 0 || loopEnd.value <= loopStart.value) return null;
  return { start: loopStart.value / total, end: loopEnd.value / total };
});

const globalSelection = computed(() => {
  if (dragSelection.value) {
    const start = Math.min(dragSelection.value.start, dragSelection.value.end);
    const end = Math.max(dragSelection.value.start, dragSelection.value.end);
    return end > start ? { start, end } : null;
  }
  return loopSelection.value;
});

const beatsPerBar = computed(() => {
  const numerator = Number(timeSignature.value.split("/")[0]);
  return Number.isFinite(numerator) && numerator > 0 ? numerator : 4;
});

const effectiveBpm = computed(() =>
  Number.isFinite(bpm.value) && bpm.value > 0 ? bpm.value : 120
);

function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const gridMarks = computed<GridMark[]>(() => {
  const total = playback.duration.value;
  if (total <= 0) return [];
  const pxPerSecond = timelineWidthPx.value / total;
  const marks: GridMark[] = [];

  if (gridUnit.value === "beats") {
    const beatSeconds = 60 / effectiveBpm.value;
    const barSeconds = beatSeconds * beatsPerBar.value;
    const pxPerBeat = beatSeconds * pxPerSecond;
    const pxPerBar = barSeconds * pxPerSecond;
    const labelSteps = [1, 2, 4, 8, 16, 32];
    const labelStep = labelSteps.find((step) => pxPerBar * step >= 64) ?? 32;
    const showBeats = pxPerBeat >= 14;
    const totalBars = Math.ceil(total / barSeconds);
    for (let bar = 0; bar <= totalBars; bar += 1) {
      const time = bar * barSeconds;
      if (time > total + 1e-6) break;
      marks.push({
        fraction: Math.min(1, time / total),
        major: true,
        label: bar % labelStep === 0 ? String(bar + 1) : null,
      });
      if (showBeats) {
        for (let beat = 1; beat < beatsPerBar.value; beat += 1) {
          const beatTime = time + beat * beatSeconds;
          if (beatTime > total) break;
          marks.push({ fraction: beatTime / total, major: false, label: null });
        }
      }
    }
  } else {
    const steps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600];
    const step = steps.find((value) => value * pxPerSecond >= 64) ?? 600;
    const subStep = steps.find((value) => value * pxPerSecond >= 16) ?? step;
    for (let time = 0; time <= total + 1e-6; time += subStep) {
      const isLabel = Math.abs(time % step) < 1e-6;
      marks.push({
        fraction: Math.min(1, time / total),
        major: isLabel,
        label: isLabel ? formatClock(time) : null,
      });
    }
  }
  return marks;
});

const snapStepSeconds = computed(() => {
  const total = playback.duration.value;
  if (total <= 0) return 0;
  const pxPerSecond = timelineWidthPx.value / total;
  if (gridUnit.value === "beats") {
    const beatSeconds = 60 / effectiveBpm.value;
    return beatSeconds * pxPerSecond >= 14 ? beatSeconds : beatSeconds * beatsPerBar.value;
  }
  const steps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600];
  return steps.find((value) => value * pxPerSecond >= 64) ?? 600;
});

function snapTime(value: number): number {
  if (!snapEnabled.value || snapStepSeconds.value <= 0) return value;
  const step = snapStepSeconds.value;
  return Math.round(value / step) * step;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function findCurrentJob(jobs: SeparationJob[]): {
  selected: SeparationJob | null;
  latest: SeparationJob | null;
} {
  const separationJobs = jobs.filter((job) => job.type === "separate");
  const latest = separationJobs[0] ?? null;
  const active = separationJobs.find((job) => job.status === "queued" || job.status === "running");
  const latestSuccess = separationJobs.find((job) => job.status === "succeeded");
  return { selected: active ?? latestSuccess ?? latest, latest };
}

function updateTimelineScroll() {
  const viewport = timelineViewport.value;
  if (!viewport) {
    timelineScroll.value = { canScrollLeft: false, canScrollRight: false };
    return;
  }
  timelineScroll.value = {
    canScrollLeft: viewport.scrollLeft > 1,
    canScrollRight: viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1,
  };
}

function observeTimelineViewport() {
  timelineResizeObserver?.disconnect();
  const viewport = timelineViewport.value;
  if (!viewport) return;

  if (typeof ResizeObserver !== "undefined") {
    timelineResizeObserver = new ResizeObserver(updateTimelineScroll);
    timelineResizeObserver.observe(viewport);
    if (viewport.firstElementChild instanceof HTMLElement) {
      timelineResizeObserver.observe(viewport.firstElementChild);
    }
  }
  updateTimelineScroll();
}

function scrollTimeline(direction: -1 | 1) {
  const viewport = timelineViewport.value;
  if (!viewport) return;
  viewport.scrollBy({
    left: direction * Math.max(viewport.clientWidth * 0.75, 240),
    behavior: "smooth",
  });
}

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
}

function clearPendingPersistence() {
  if (persistenceTimer != null) {
    clearTimeout(persistenceTimer);
    persistenceTimer = null;
  }
}

async function savePlaybackPreferences() {
  const currentProject = project.value;
  if (!currentProject) return;
  const snapshot = { originalKey: originalKey.value, pitchOffset: pitchOffset.value };
  if (
    snapshot.originalKey === lastSavedPreferences.originalKey &&
    snapshot.pitchOffset === lastSavedPreferences.pitchOffset
  ) {
    return;
  }

  try {
    const saved = await updatePlaybackPreferences(currentProject.id, {
      originalKey: snapshot.originalKey,
      pitchOffset: snapshot.pitchOffset,
    });
    lastSavedPreferences = saved;
    playbackSaveNotice.value = "";
    // The user changed the values while the request was in flight: persist again.
    if (originalKey.value !== saved.originalKey || pitchOffset.value !== saved.pitchOffset) {
      schedulePlaybackPreferencesSave();
    }
  } catch (caught) {
    playbackSaveNotice.value = `Playback preferences could not be saved: ${errorMessage(
      caught,
      "the API is unavailable."
    )}`;
  }
}

function schedulePlaybackPreferencesSave() {
  if (!project.value) return;
  if (
    originalKey.value === lastSavedPreferences.originalKey &&
    pitchOffset.value === lastSavedPreferences.pitchOffset
  ) {
    return;
  }
  clearPendingPersistence();
  persistenceTimer = setTimeout(() => {
    persistenceTimer = null;
    void savePlaybackPreferences();
  }, 600);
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

async function detectOriginalKey(blob: Blob, version: number) {
  // Only the leading, size-capped portion is analysed; detectKey also caps the buffer.
  const input = blob.size > MAX_KEY_DETECTION_BYTES ? blob.slice(0, MAX_KEY_DETECTION_BYTES) : blob;
  const audioData = await input.arrayBuffer().catch(() => null);
  if (!audioData || version !== requestVersion) return;
  const result = await detectKey(audioData);
  if (version !== requestVersion) return;
  // A user-provided key always wins over the best-effort detection.
  if (!originalKey.value) originalKey.value = result.key;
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

  const stillCurrent = () => !signal.aborted && version === requestVersion;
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
      if (track.kind === "source" && preloaded.blob)
        void detectOriginalKey(preloaded.blob, version);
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
      if (signal.aborted || version !== requestVersion) return;
      const track = tracks[index];
      index += 1;
      await loadTrackMedia(track, signal, version);
    }
  };
  await Promise.all([worker(), worker()]);
}

async function loadProject() {
  const version = ++requestVersion;
  requestController?.abort();
  const controller = new AbortController();
  requestController = controller;
  const { signal } = controller;

  loadState.value = "loading";
  projectError.value = "";
  modelNotice.value = "";
  playbackSaveNotice.value = "";
  clearPendingPersistence();
  project.value = null;
  currentJob.value = null;
  workspaceTracks.value = [];
  selectedTrackId.value = null;
  originalKey.value = null;
  pitchOffset.value = 0;
  releaseAllObjectUrls();
  playback.configure([]);

  const projectId = route.params.projectId;
  if (typeof projectId !== "string" || !projectId) {
    loadState.value = "error";
    projectError.value = "The project identifier is missing.";
    return;
  }

  try {
    const details = await getProjectDetails(projectId, signal);
    if (signal.aborted || version !== requestVersion) return;

    let selectedJob: SeparationJob | null = null;
    try {
      const jobId = route.query.jobId;
      if (typeof jobId === "string" && jobId) {
        const requestedJob = await getSeparationJob(jobId, signal);
        if (requestedJob.projectId !== projectId || requestedJob.type !== "separate") {
          modelNotice.value = "The selected separation job does not belong to this project.";
        } else {
          selectedJob = requestedJob;
        }
      } else {
        const jobs = await listProjectSeparationJobs(projectId, signal);
        const { selected, latest } = findCurrentJob(jobs);
        selectedJob = selected;
        if (latest?.status === "failed" && selected?.status === "succeeded") {
          modelNotice.value =
            "The latest attempt failed. Showing the most recent successful separation.";
        }
      }
      if (selectedJob && !selectedJob.model) {
        modelNotice.value =
          "The selected separation model could not be verified. Only the original mix is shown.";
      } else if (selectedJob?.status === "succeeded" && selectedJob.stems.length === 0) {
        modelNotice.value =
          "The completed separation returned no stem metadata. Only the original mix is shown.";
      }
    } catch (caught) {
      if (signal.aborted || version !== requestVersion) return;
      modelNotice.value = `Separation details could not be loaded: ${errorMessage(caught, "the job service is unavailable.")}`;
    }

    if (signal.aborted || version !== requestVersion) return;
    project.value = details;
    currentJob.value = selectedJob;
    originalKey.value = details.originalKey;
    pitchOffset.value = details.pitchOffset;
    lastSavedPreferences = { originalKey: details.originalKey, pitchOffset: details.pitchOffset };
    void pitchShift.setSemitones(details.pitchOffset);
    const baseTracks = createWorkspaceTracks(details, selectedJob);
    const metronomeTrack: WorkspaceTrack = {
      id: `metronome-${details.id}`,
      trackId: null,
      startOffsetMs: 0,
      fileId: null,
      name: "Metronome",
      kind: "metronome",
      stemKind: null,
      mediaUrl: null,
      mediaState: "unavailable",
      mediaError: null,
      waveform: null,
      waveformState: "unavailable",
      waveformError: null,
      downloadError: null,
    };
    workspaceTracks.value = baseTracks.length
      ? [baseTracks[0], metronomeTrack, ...baseTracks.slice(1)]
      : [metronomeTrack];
    metronomeTrackId = metronomeTrack.id;
    selectedTrackId.value = workspaceTracks.value[0]?.id ?? null;
    playback.configure(workspaceTracks.value.map((track) => track.id));
    if (baseTracks.some((track) => track.kind === "stem")) {
      playback.toggleMute(baseTracks[0].id);
    }
    await nextTick();
    observeTimelineViewport();
    loadState.value = "ready";
    void loadTracksWithConcurrency(workspaceTracks.value, signal, version);
  } catch (caught) {
    if (signal.aborted || version !== requestVersion) return;
    loadState.value = "error";
    projectError.value = errorMessage(caught, "Unable to load this project.");
  }
}

function controlsFor(trackId: string): TrackPlaybackControls {
  return (
    playback.getControl(trackId) ?? {
      id: trackId,
      available: false,
      muted: false,
      solo: false,
      volume: 0.8,
      pan: 0,
    }
  );
}

function setAudioElement(trackId: string, element: HTMLAudioElement | null) {
  playback.setAudioElement(trackId, element);
  pitchShift.attach(trackId, element);
}

function handleTrackMediaReady(track: WorkspaceTrack) {
  track.mediaState = "ready";
  track.mediaError = null;
  playback.setTrackAvailable(track.id, true);
}

function handleTrackFailure(track: WorkspaceTrack) {
  track.mediaState = "error";
  track.mediaError = "Audio playback failed. Reload the signed media URL and try again.";
  playback.setTrackAvailable(track.id, false);
}

async function retryTrack(track: WorkspaceTrack) {
  if (!requestController || !track.fileId) return;
  track.mediaUrl = null;
  await nextTick();
  await loadTrackMedia(track, requestController.signal, requestVersion);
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

function onTrackEnded(trackId: string) {
  if (playback.controls.value.find((control) => control.available)?.id === trackId)
    playback.pause();
}

function seekToFraction(fraction: number) {
  if (recordingLocked.value) return;
  const total = playback.duration.value;
  if (total <= 0) return;
  clearSelection();
  const target = snapTime(fraction * total);
  playback.seek(target);
  metronome.resync(target);
}

function onTrackSeek(trackId: string, fraction: number) {
  selectedTrackId.value = trackId;
  seekToFraction(fraction);
}

function clearSelection() {
  loopEnabled.value = false;
  loopStart.value = 0;
  loopEnd.value = 0;
  dragSelection.value = null;
}

function beginSelection(fraction: number) {
  dragSelection.value = { start: fraction, end: fraction };
}

function extendSelection(fraction: number) {
  if (!dragSelection.value) return;
  dragSelection.value = { start: dragSelection.value.start, end: fraction };
}

function commitSelection(start: number, end: number) {
  const total = playback.duration.value;
  dragSelection.value = null;
  if (total <= 0) return;
  loopStart.value = snapTime(start * total);
  loopEnd.value = snapTime(end * total);
  loopEnabled.value = loopEnd.value > loopStart.value;
}

function rulerFraction(event: PointerEvent): number {
  const element = event.currentTarget as HTMLElement;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
}

function onRulerDown(event: PointerEvent) {
  rulerDragStart.value = rulerFraction(event);
  beginSelection(rulerDragStart.value);
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
}

function onRulerMove(event: PointerEvent) {
  if (rulerDragStart.value == null) return;
  extendSelection(rulerFraction(event));
}

function onRulerUp(event: PointerEvent) {
  if (rulerDragStart.value == null) return;
  const start = rulerDragStart.value;
  const end = rulerFraction(event);
  rulerDragStart.value = null;
  if (Math.abs(end - start) > 0.01) {
    commitSelection(Math.min(start, end), Math.max(start, end));
  } else {
    seekToFraction(start);
  }
}

function seekBy(delta: number) {
  if (recordingLocked.value) return;
  playback.seek(playback.currentTime.value + delta);
}

function onTransportSeek(time: number) {
  if (recordingLocked.value) return;
  playback.seek(time);
}

function toggleLoop() {
  if (recordingLocked.value) return;
  if (!loopEnabled.value && loopEnd.value <= loopStart.value && playback.duration.value > 0) {
    loopStart.value = 0;
    loopEnd.value = playback.duration.value;
  }
  loopEnabled.value = !loopEnabled.value;
}

function clearLoop() {
  loopEnabled.value = false;
  loopStart.value = 0;
  loopEnd.value = 0;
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

async function startPlayback() {
  // Resume before playing so the shifted graph never starts against a suspended context.
  await pitchShift.resume();
  const started = await playback.play();
  if (!started) await pitchShift.suspend();
}

function pausePlayback() {
  playback.pause();
}

function onDownloadCurrent() {
  const track = selectedTrack.value;
  if (track) void downloadTrack(track);
}

watch(
  () => playback.currentTime.value,
  (time) => {
    if (!loopEnabled.value) return;
    if (loopEnd.value > loopStart.value && time >= loopEnd.value) playback.seek(loopStart.value);
  }
);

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
  const control = metronomeTrackId ? playback.getControl(metronomeTrackId) : undefined;
  const soloActive = playback.controls.value.some((item) => item.available && item.solo);
  return {
    bpm: effectiveBpm.value,
    beatsPerBar: beatsPerBar.value,
    volume: control?.volume ?? 0.8,
    muted: !control || control.muted || (soloActive && !control.solo),
    latencySeconds: pitchLatency.value,
  };
}

watch(playback.isPlaying, (playing) => {
  if (playing && metronomeTrackId) {
    metronome.start(playback.currentTime.value, () => playback.currentTime.value, metronomeConfig);
  } else {
    metronome.stop();
  }
  if (!playing) void pitchShift.suspend();
});

watch([originalKey, pitchOffset], schedulePlaybackPreferencesSave);

watch(
  () => [route.params.projectId, route.query.jobId] as const,
  () => void loadProject(),
  { immediate: true }
);

const recordingState = ref<RecordingState>({ phase: "idle" });
// While the mic captures, moving the playhead would silently invalidate the take offset.
const recordingLocked = computed(() => recordingState.value.phase === "recording");
const inputDevices = ref<InputDevice[]>([]);
const selectedDeviceId = ref("");
const recordingNotice = ref("");
let previousRecordingPhase: RecordingState["phase"] = "idle";

async function loadInputDevices() {
  try {
    inputDevices.value = await listInputDevices();
  } catch {
    inputDevices.value = [];
  }
}

const recordingSession = createRecordingSession({
  requestMicrophone,
  countIn,
  createRecorder,
  saveTake: async (take) => {
    const projectId = route.params.projectId;
    if (typeof projectId !== "string") throw new Error("Project is not available.");
    const saved = await saveRecording(projectId, {
      blob: take.blob,
      startOffsetMs: take.startOffsetMs,
    });
    const workspaceTrack = createRecordedWorkspaceTrack(saved);
    workspaceTracks.value = [...workspaceTracks.value, workspaceTrack];
    // Read the reactive proxy back: mutating the raw object would not re-render.
    const added = workspaceTracks.value[workspaceTracks.value.length - 1];
    playback.addTrack(added.id);
    void loadTrackMedia(added, new AbortController().signal, requestVersion);
    return saved;
  },
  playStems: async () => {
    if (!playback.isPlaying.value) await startPlayback();
  },
  pauseStems: pausePlayback,
  currentPlayheadMs: () => compensateAudibleTime(playback.clockTime(), pitchLatency.value) * 1000,
  getBpm: () => effectiveBpm.value,
  beatsPerBar: () => beatsPerBar.value,
  onStateChange: (state) => {
    recordingState.value = state;
    // Levels re-emit `recording` continuously; only refresh devices on entry.
    if (state.phase === "recording" && previousRecordingPhase !== "recording") {
      void loadInputDevices();
    }
    previousRecordingPhase = state.phase;
  },
});

void loadInputDevices();

function startRecording() {
  recordingNotice.value = "";
  void recordingSession.start(selectedDeviceId.value || undefined);
}

function stopRecording() {
  void recordingSession.stop();
}

function cancelRecording() {
  recordingSession.cancel();
}

async function renameRecordedTrack(track: WorkspaceTrack, name: string) {
  if (!track.trackId) return;
  try {
    const updated = await updateRecordedTrack(track.trackId, { name });
    track.name = updated.name;
  } catch (caught) {
    recordingNotice.value = errorMessage(caught, "The take could not be renamed.");
  }
}

async function removeRecordedTrack(track: WorkspaceTrack) {
  if (!track.trackId) return;
  if (!window.confirm(`Delete the take "${track.name}"? This cannot be undone.`)) return;
  try {
    await deleteRecordedTrack(track.trackId);
    playback.removeTrack(track.id);
    releaseObjectUrl(track.id);
    workspaceTracks.value = workspaceTracks.value.filter((candidate) => candidate.id !== track.id);
  } catch (caught) {
    recordingNotice.value = errorMessage(caught, "The take could not be deleted.");
  }
}

onBeforeUnmount(() => {
  recordingSession.cancel();
  requestVersion += 1;
  requestController?.abort();
  timelineResizeObserver?.disconnect();
  clearPendingPersistence();
  if (playheadFrame) cancelAnimationFrame(playheadFrame);
  metronome.stop();
  releaseAllObjectUrls();
  playback.pause();
  pitchShift.dispose();
});
</script>

<template>
  <div ref="workspaceRoot" class="flex min-h-full flex-col">
    <div class="flex flex-col gap-2 border-b border-line px-3 py-2 sm:px-5">
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <BaseButton :to="'/separate'" variant="primary">Separate Stems</BaseButton>
          <BaseButton
            aria-label="Reload project"
            :disabled="loadState === 'loading'"
            title="Reload project"
            type="button"
            variant="secondary"
            @click="loadProject"
          >
            <i aria-hidden="true" class="fa-solid fa-rotate-right text-base" />
          </BaseButton>
          <p class="ml-1 hidden min-w-0 items-center gap-2 text-xs text-muted sm:flex">
            <span class="truncate font-medium text-primary">{{ project?.name || "Project" }}</span>
            <StatusBadge v-if="project" :status="project.status" />
          </p>
        </div>
        <div class="flex min-w-0 flex-1 items-center gap-2 lg:justify-end">
          <div
            aria-label="Time ruler"
            class="relative h-7 min-w-0 flex-1 overflow-hidden rounded-md border border-line bg-panel-raised/40 lg:max-w-xl"
            role="group"
          >
            <span
              v-for="(mark, index) in gridMarks"
              :key="index"
              class="absolute top-0 flex h-full items-center border-l pl-1 text-[9px] tabular-nums text-muted"
              :class="mark.major ? 'border-line/70' : 'border-line/30'"
              :style="{ left: `${mark.fraction * 100}%` }"
            >
              {{ mark.label ?? "" }}
            </span>
            <span
              aria-hidden="true"
              class="absolute inset-y-0 w-px bg-accent-strong"
              :style="{ left: 'calc(var(--svs-progress, 0) * 100%)' }"
            />
          </div>
          <details class="relative shrink-0">
            <summary
              aria-label="Timeline settings"
              class="flex size-8 cursor-pointer list-none items-center justify-center rounded-md border border-line text-muted hover:text-primary [&::-webkit-details-marker]:hidden"
            >
              <i aria-hidden="true" class="fa-solid fa-gear text-base" />
            </summary>
            <div
              class="menu-panel absolute right-0 top-full z-20 mt-1 w-56 origin-top rounded-lg border border-line bg-panel p-1 text-xs"
            >
              <p class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                Grid units
              </p>
              <button
                class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary"
                type="button"
                @click="gridUnit = 'beats'"
              >
                <span class="w-3 text-accent">{{ gridUnit === "beats" ? "✓" : "" }}</span>
                Beats and measures
              </button>
              <button
                class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary"
                type="button"
                @click="gridUnit = 'seconds'"
              >
                <span class="w-3 text-accent">{{ gridUnit === "seconds" ? "✓" : "" }}</span>
                Minutes and seconds
              </button>
              <label
                class="mt-1 flex items-center gap-2 border-t border-line px-2 py-1.5 text-muted"
              >
                <input v-model="snapEnabled" class="accent-accent" type="checkbox" />
                Snap to grid
              </label>
              <div class="mt-1 grid gap-1 border-t border-line px-2 py-1.5 text-muted">
                <label class="flex items-center justify-between gap-2">
                  <span>BPM</span>
                  <input
                    v-model.number="bpm"
                    class="w-16 rounded border border-line bg-canvas px-1 text-right text-primary"
                    max="240"
                    min="40"
                    type="number"
                  />
                </label>
                <label class="flex items-center justify-between gap-2">
                  <span>Time sig.</span>
                  <input
                    v-model="timeSignature"
                    class="w-16 rounded border border-line bg-canvas px-1 text-right text-primary"
                  />
                </label>
              </div>
              <button
                class="mt-1 block w-full rounded border-t border-line px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary"
                type="button"
                @click="zoom = 1"
              >
                Reset zoom
              </button>
              <button
                class="block w-full rounded px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary disabled:opacity-40"
                :disabled="loopEnd <= loopStart"
                type="button"
                @click="clearLoop"
              >
                Clear loop
              </button>
            </div>
          </details>
          <button
            aria-label="Zoom out"
            class="flex size-8 items-center justify-center rounded-md border border-line text-muted hover:text-primary disabled:opacity-40"
            :disabled="zoom <= 1"
            type="button"
            @click="zoom = Math.max(1, zoom - 0.5)"
          >
            −
          </button>
          <button
            aria-label="Zoom in"
            class="flex size-8 items-center justify-center rounded-md border border-line text-muted hover:text-primary disabled:opacity-40"
            :disabled="zoom >= 4"
            type="button"
            @click="zoom = Math.min(4, zoom + 0.5)"
          >
            +
          </button>
        </div>
      </div>
      <p
        v-if="modelNotice"
        class="rounded-lg border border-amber-300/20 bg-amber-200/5 px-3 py-2 text-xs text-amber-100"
        role="status"
      >
        {{ modelNotice }}
      </p>
      <p
        v-if="pitchNotice"
        class="rounded-lg border border-amber-300/20 bg-amber-200/5 px-3 py-2 text-xs text-amber-100"
        role="status"
      >
        {{ pitchNotice }}
      </p>
      <p
        v-if="playbackSaveNotice"
        class="rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2 text-xs text-rose-100"
        role="status"
      >
        {{ playbackSaveNotice }}
      </p>
      <p
        v-if="workspaceNotice"
        class="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted"
        role="status"
      >
        {{ workspaceNotice }}
      </p>
    </div>

    <section
      v-if="loadState === 'loading'"
      aria-busy="true"
      aria-live="polite"
      class="state-in m-3 rounded-2xl border border-line bg-panel p-4 sm:p-6"
    >
      <span class="sr-only">Loading project</span>
      <div class="flex items-center justify-between gap-4">
        <SkeletonBlock class="h-6 w-48" />
        <SkeletonBlock class="h-8 w-24 rounded-lg" />
      </div>
      <div class="mt-6 space-y-3">
        <div v-for="index in 4" :key="index" class="flex items-center gap-4">
          <SkeletonBlock class="h-10 w-56 shrink-0" />
          <SkeletonBlock class="h-10 flex-1" />
        </div>
      </div>
      <div class="mt-6 flex items-center gap-3">
        <SkeletonBlock class="size-11 rounded-full" />
        <SkeletonBlock class="h-4 w-1/3" />
      </div>
    </section>

    <section
      v-else-if="loadState === 'error'"
      class="state-in m-3 rounded-2xl border border-line bg-panel p-6 sm:p-8"
    >
      <p class="text-sm text-rose-200" role="alert">{{ projectError }}</p>
      <BaseButton class="mt-5" type="button" variant="secondary" @click="loadProject"
        >Try again</BaseButton
      >
    </section>

    <template v-else-if="project">
      <div class="flex items-center justify-between gap-2 px-3 pt-2 sm:px-5">
        <p class="text-[11px] uppercase tracking-wider text-muted">
          {{ workspaceTracks.length }} {{ workspaceTracks.length === 1 ? "track" : "tracks" }} ·
          source, metronome, stems and takes
        </p>
        <div
          v-if="timelineScroll.canScrollLeft || timelineScroll.canScrollRight"
          class="flex items-center gap-2"
        >
          <button
            aria-label="Scroll timeline left"
            class="flex size-8 items-center justify-center rounded-md border border-line text-muted transition-colors hover:border-accent/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="!timelineScroll.canScrollLeft"
            type="button"
            @click="scrollTimeline(-1)"
          >
            <i aria-hidden="true" class="fa-solid fa-chevron-left text-base" />
          </button>
          <button
            aria-label="Scroll timeline right"
            class="flex size-8 items-center justify-center rounded-md border border-line text-muted transition-colors hover:border-accent/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="!timelineScroll.canScrollRight"
            type="button"
            @click="scrollTimeline(1)"
          >
            <i aria-hidden="true" class="fa-solid fa-chevron-right text-base" />
          </button>
        </div>
      </div>

      <div
        ref="timelineViewport"
        aria-describedby="timeline-scroll-help"
        aria-label="Scrollable audio timeline"
        class="mt-1 touch-pan-x overflow-x-auto overscroll-x-contain border-y border-line bg-panel focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
        role="region"
        tabindex="0"
        @scroll="updateTimelineScroll"
      >
        <div class="min-w-[54rem]" :style="{ minWidth: `${timelineWidthPx}px` }">
          <div class="grid grid-cols-[15rem_minmax(0,1fr)] bg-panel-raised/30">
            <p
              class="sticky left-0 z-10 border-r border-line bg-panel-raised px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted"
            >
              Tracks
            </p>
            <div
              class="relative h-8 cursor-crosshair touch-none"
              aria-label="Timeline ruler"
              role="group"
              @pointerdown="onRulerDown"
              @pointermove="onRulerMove"
              @pointerup="onRulerUp"
            >
              <span
                v-for="(mark, index) in gridMarks"
                :key="index"
                class="absolute top-0 flex h-full items-center border-l pl-1 text-[9px] tabular-nums text-muted"
                :class="mark.major ? 'border-line' : 'border-line/30'"
                :style="{ left: `${mark.fraction * 100}%` }"
              >
                {{ mark.label ?? "" }}
              </span>
              <div
                v-if="globalSelection"
                aria-hidden="true"
                class="absolute inset-y-0 border-x border-accent/60 bg-accent/20"
                :style="{
                  left: `${globalSelection.start * 100}%`,
                  width: `${(globalSelection.end - globalSelection.start) * 100}%`,
                }"
              />
            </div>
          </div>

          <div class="relative">
            <AudioTrackRow
              v-for="track in workspaceTracks"
              :key="track.id"
              :download-busy="downloadingTrackId === track.id"
              :grid-marks="gridMarks"
              :muted="controlsFor(track.id).muted"
              :pan="controlsFor(track.id).pan"
              :selected="selectedTrackId === track.id"
              :solo="controlsFor(track.id).solo"
              :track="track"
              :volume="controlsFor(track.id).volume"
              @audio-element="setAudioElement(track.id, $event)"
              @delete="removeRecordedTrack(track)"
              @download="downloadTrack(track)"
              @ended="onTrackEnded(track.id)"
              @media-error="handleTrackFailure(track)"
              @media-ready="handleTrackMediaReady(track)"
              @metadata="playback.setDuration(track.id, $event)"
              @mute="playback.toggleMute(track.id)"
              @pan="playback.setPan(track.id, $event)"
              @rename="renameRecordedTrack(track, $event)"
              @retry="retryTrack(track)"
              @seek="onTrackSeek(track.id, $event)"
              @select="selectedTrackId = track.id"
              @select-commit="commitSelection"
              @select-move="extendSelection"
              @select-start="beginSelection"
              @solo="playback.toggleSolo(track.id)"
              @time-update="playback.updateFromTrack(track.id, $event)"
              @volume="playback.setVolume(track.id, $event)"
            />
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-y-0 left-[15rem] right-0 z-[5]"
            >
              <div
                v-if="globalSelection"
                class="absolute inset-y-0 border-x border-accent/60 bg-accent/15"
                :style="{
                  left: `${globalSelection.start * 100}%`,
                  width: `${(globalSelection.end - globalSelection.start) * 100}%`,
                }"
              />
              <span
                class="absolute inset-y-0 w-px bg-accent-strong"
                :style="{ left: 'calc(var(--svs-progress, 0) * 100%)' }"
              />
            </div>
          </div>
        </div>
      </div>

      <p id="timeline-scroll-help" class="px-3 pt-2 text-[11px] text-muted sm:px-5">
        Swipe or use the arrows to move the timeline. Click a waveform to seek; drag to set a loop
        region.
      </p>
    </template>

    <p v-if="recordingNotice" class="px-3 pt-2 text-xs text-rose-200 sm:px-5" role="alert">
      {{ recordingNotice }}
    </p>
    <RecordControls
      v-if="loadState === 'ready'"
      :beats-per-bar="beatsPerBar"
      :device-id="selectedDeviceId"
      :devices="inputDevices"
      :state="recordingState"
      @cancel="cancelRecording"
      @start="startRecording"
      @stop="stopRecording"
      @update:device-id="selectedDeviceId = $event"
    />

    <PlaybackTransport
      v-if="loadState === 'ready'"
      class="mt-auto"
      :bpm="effectiveBpm"
      :can-play="
        workspaceTracks.every((track) => track.mediaState !== 'loading') &&
        playback.controls.value.some((control) => control.available)
      "
      :current-time="playback.currentTime.value"
      :duration="playback.duration.value"
      :error="playback.error.value"
      :grid-unit="gridUnit"
      :is-playing="playback.isPlaying.value"
      :key-label="keyLabel"
      :loop="loopEnabled"
      :master-volume="playback.masterVolume.value"
      :pitch-offset="pitchOffset"
      :time-signature="timeSignature"
      :track-label="project?.name || 'Untitled'"
      @download="onDownloadCurrent"
      @forward="seekBy(5)"
      @master-volume="playback.setMasterVolume($event)"
      @pause="pausePlayback"
      @pitch="changePitch"
      @play="startPlayback"
      @reset-pitch="resetPitch"
      @rewind="seekBy(-5)"
      @seek="onTransportSeek"
      @toggle-loop="toggleLoop"
    />
  </div>
</template>
