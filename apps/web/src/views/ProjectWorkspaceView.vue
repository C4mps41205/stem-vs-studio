<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRoute } from "vue-router";
import LyricsPanel from "../components/workspace/LyricsPanel.vue";
import PlaybackTransport from "../components/workspace/PlaybackTransport.vue";
import RecordControls from "../components/workspace/RecordControls.vue";
import WorkspaceTimelinePanel from "../components/workspace/WorkspaceTimelinePanel.vue";
import WorkspaceToolbar from "../components/workspace/WorkspaceToolbar.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import SkeletonBlock from "../components/ui/SkeletonBlock.vue";
import { platform } from "../platform";
import { errorMessage } from "../services/api";
import {
  createChordAnalysisJob,
  getChordAnalysisJob,
  listChordAnalyses,
} from "../services/chord-analysis";
import { formatKeyLabel } from "../services/key-detection";
import {
  createExportJob,
  getExportDownloadUrl,
  getLatestExport,
  getProjectDetails,
  type ExportDownloadUrl,
  type ExportSummary,
  type ProjectDetails,
} from "../services/projects";
import { createTempoAnalysisJob, getTempoAnalysisJob } from "../services/projects";
import {
  getSeparationJob,
  listProjectSeparationJobs,
  type SeparationJob,
} from "../services/separation";
import { separationEngineLabel } from "../services/separation-models";
import { createWorkspaceTracks, type WorkspaceTrack } from "../services/workspace";
import { usePlaybackPreferences } from "../composables/usePlaybackPreferences";
import { useTimelineGrid } from "../composables/useTimelineGrid";
import { useTimelineSelection } from "../composables/useTimelineSelection";
import { useTrackChords } from "../composables/useTrackChords";
import { useWorkspaceMedia } from "../composables/useWorkspaceMedia";
import { useWorkspacePlayback } from "../composables/useWorkspacePlayback";
import { useWorkspaceRecording } from "../composables/useWorkspaceRecording";
import { useWorkspaceTimeline } from "../composables/useWorkspaceTimeline";

defineOptions({ name: "ProjectWorkspaceView" });

const route = useRoute();
const project = ref<ProjectDetails | null>(null);
const workspaceTracks = ref<WorkspaceTrack[]>([]);
const currentJob = ref<SeparationJob | null>(null);
const loadState = ref<"loading" | "ready" | "error">("loading");
const projectError = ref("");
const modelNotice = ref("");
const selectedTrackId = ref<string | null>(null);
const workspaceRoot = ref<HTMLElement | null>(null);
const pitchOffset = ref(0);
const originalKey = ref<string | null>(null);

let metronomeTrackId: string | null = null;
let requestVersion = 0;
let requestController: AbortController | null = null;

const {
  playback,
  metronome,
  pitchShift,
  pitchNotice,
  pitchUnavailable,
  pitchLatency,
  startPlayback,
  pausePlayback,
  changePitch,
  resetPitch,
  disposePlayback,
} = useWorkspacePlayback({
  workspaceRoot,
  getBpm: () => effectiveBpm.value,
  getBeatOffsetMs: () => timeline.version.value?.beatOffsetMs ?? 0,
  getBeatsPerBar: () => beatsPerBar.value,
  pitchOffset,
  getMetronomeTrackId: () => metronomeTrackId,
});

const snapTimeRef = { fn: (seconds: number) => seconds };
const timeline = useWorkspaceTimeline({
  projectId: () => (typeof route.params.projectId === "string" ? route.params.projectId : null),
  durationMs: () => Math.round(playback.duration.value * 1000),
  snapTime: (seconds: number) => snapTimeRef.fn(seconds),
});
const bpm = timeline.bpm;
const timeSignature = timeline.timeSignature;

const {
  zoom,
  timelineViewport,
  timelineScroll,
  gridUnit,
  snapEnabled,
  timelineWidthPx,
  beatsPerBar,
  effectiveBpm,
  gridMarks,
  snapTime,
  updateTimelineScroll,
  observeTimelineViewport,
  scrollTimeline,
  disposeTimeline,
} = useTimelineGrid({ duration: playback.duration, bpm, timeSignature });
snapTimeRef.fn = snapTime;

const exportJob = ref<{ id: string; status: string } | null>(null);
const exportSummary = ref<ExportSummary | null>(null);
const exportUrl = ref<ExportDownloadUrl | null>(null);
const exportLoading = ref(false);
const exportError = ref("");
const exportNotice = ref("");
let exportPollTimer: number | null = null;

const tempoAnalysisLoading = ref(false);
const tempoAnalysisError = ref("");
const tempoAnalysisNotice = ref("");
let tempoAnalysisController: AbortController | null = null;

function waitForTempoAnalysis(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("The operation was aborted.", "AbortError"));
      return;
    }

    const timeout = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, 2000);
    const abort = () => {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function createExport() {
  const projectId = route.params.projectId;
  if (typeof projectId !== "string" || !projectId) return;
  exportLoading.value = true;
  exportError.value = "";
  exportNotice.value = "";
  try {
    const job = await createExportJob(projectId);
    exportJob.value = { id: job.id, status: job.status };
    exportNotice.value = "Export job created. Rendering…";
    await pollLatestExport();
  } catch (caught) {
    exportError.value = errorMessage(caught, "Unable to start export.");
    exportLoading.value = false;
  }
}

async function createTempoAnalysis() {
  const projectId = route.params.projectId;
  if (typeof projectId !== "string" || !projectId) return;
  tempoAnalysisController?.abort();
  const controller = new AbortController();
  tempoAnalysisController = controller;
  tempoAnalysisLoading.value = true;
  tempoAnalysisError.value = "";
  tempoAnalysisNotice.value = "";
  try {
    let job = await createTempoAnalysisJob(projectId, controller.signal);
    tempoAnalysisNotice.value = "Tempo analysis job created. Detecting tempo…";
    while (job.status === "queued" || job.status === "running") {
      await waitForTempoAnalysis(controller.signal);
      job = await getTempoAnalysisJob(job.id, controller.signal);
    }
    if (job.status === "failed") {
      throw new Error(job.errorMessage || "Tempo analysis failed.");
    }
    await timeline.load(controller.signal);
    if (timeline.error.value) {
      throw new Error(
        `Tempo was detected, but the timeline could not be refreshed: ${timeline.error.value}`
      );
    }
    tempoAnalysisNotice.value = `Tempo analysis complete. Metronome set to ${effectiveBpm.value} BPM.`;
  } catch (caught) {
    if (!controller.signal.aborted) {
      tempoAnalysisError.value = errorMessage(caught, "Unable to analyze tempo.");
    }
  } finally {
    if (tempoAnalysisController === controller) {
      tempoAnalysisController = null;
      tempoAnalysisLoading.value = false;
    }
  }
}

async function pollLatestExport() {
  const projectId = route.params.projectId;
  if (typeof projectId !== "string" || !projectId) return;
  try {
    const summary = await getLatestExport(projectId);
    exportSummary.value = summary;
    if (summary && !summary.expired && summary.fileObjectId) {
      try {
        const url = await getExportDownloadUrl(summary.id);
        exportUrl.value = url;
        exportNotice.value = "Export ready. Click to download.";
      } catch {
        // URL not ready yet, will retry on next poll
      }
    }
    exportLoading.value = false;
  } catch (caught) {
    exportError.value = errorMessage(caught, "Unable to check export status.");
    exportLoading.value = false;
  }
}

function startExportPoll() {
  if (exportPollTimer) clearInterval(exportPollTimer);
  exportPollTimer = window.setInterval(() => {
    void pollLatestExport();
  }, 3000);
}

function stopExportPoll() {
  if (exportPollTimer) {
    clearInterval(exportPollTimer);
    exportPollTimer = null;
  }
}

function downloadExport() {
  if (!exportUrl.value?.url) return;
  void platform.fileSaver
    .saveUrl(exportUrl.value.url, "stem-vs-studio-export.zip")
    .catch((caught) => {
      exportError.value = errorMessage(caught, "The export could not be saved.");
    });
}

const {
  downloadingTrackId,
  releaseObjectUrl,
  releaseAllObjectUrls,
  loadTrackMedia,
  loadTracksWithConcurrency,
  retryTrack,
  downloadTrack,
  canRedetectKey,
  keyDetectionBusy,
  keyDetectionError,
  redetectOriginalKey,
} = useWorkspaceMedia({
  playback,
  originalKey,
  request: () => ({ controller: requestController, version: requestVersion }),
});

const trackChords = useTrackChords({
  projectId: () => (typeof route.params.projectId === "string" ? route.params.projectId : null),
  api: {
    list: listChordAnalyses,
    createJob: createChordAnalysisJob,
    getJob: getChordAnalysisJob,
  },
});
const chordPanelTrackId = ref<string | null>(null);
const lyricsPanelOpen = ref(true);
const lyricsChordData = computed(() => {
  const analyses = Object.values(trackChords.analyses.value);
  const sourceFileId = project.value?.sourceFileId;
  const source = sourceFileId ? trackChords.analyses.value[sourceFileId] : undefined;
  if (source) return { segments: source.chords, label: "Original mix" };
  for (const stemKind of ["piano", "guitar", "other"]) {
    const match = analyses.find((analysis) => analysis.stemKind === stemKind);
    if (match) return { segments: match.chords, label: match.trackName };
  }
  return { segments: [], label: null };
});

function openTrackChords(track: WorkspaceTrack) {
  const previousId = chordPanelTrackId.value;
  if (previousId === track.id) {
    closeTrackChords();
    return;
  }
  if (previousId) trackChords.cancel(previousId);
  chordPanelTrackId.value = track.id;
  void trackChords.analyze(track);
}

function closeTrackChords() {
  if (chordPanelTrackId.value) trackChords.cancel(chordPanelTrackId.value);
  chordPanelTrackId.value = null;
}

function requestLyricsChords() {
  const source = workspaceTracks.value.find((track) => track.kind === "source");
  if (source) void trackChords.analyze(source);
}

function reanalyzeTrackChords(track: WorkspaceTrack) {
  void trackChords.analyze(track, true);
}

function deleteTrack(track: WorkspaceTrack) {
  trackChords.remove(track.id);
  if (chordPanelTrackId.value === track.id) chordPanelTrackId.value = null;
  removeRecordedTrack(track);
}

function retryTrackAudio(track: WorkspaceTrack) {
  trackChords.remove(track.id);
  if (chordPanelTrackId.value === track.id) chordPanelTrackId.value = null;
  void retryTrack(track);
}

const {
  playbackSaveNotice,
  setLastSaved,
  clearPendingPersistence,
  schedulePlaybackPreferencesSave,
} = usePlaybackPreferences({
  projectId: () => project.value?.id ?? null,
  originalKey,
  pitchOffset,
});

const {
  recordingState,
  recordingLocked,
  inputDevices,
  selectedDeviceId,
  recordingNotice,
  startRecording,
  stopRecording,
  cancelRecording,
  renameRecordedTrack,
  removeRecordedTrack,
  disposeRecording,
} = useWorkspaceRecording({
  route,
  playback,
  workspaceTracks,
  loadTrackMedia,
  requestVersion: () => requestVersion,
  startPlayback,
  pausePlayback,
  pitchLatency,
  effectiveBpm,
  beatsPerBar,
  releaseObjectUrl,
});

function seekToFraction(fraction: number) {
  if (recordingLocked.value) return;
  const total = playback.duration.value;
  if (total <= 0) return;
  clearSelection();
  const target = snapTime(fraction * total);
  playback.seek(target);
  metronome.resync(target);
}

const {
  loopEnabled,
  loopStart,
  loopEnd,
  globalSelection,
  clearSelection,
  commitSelection,
  extendSelection,
  beginSelection,
  onRulerDown,
  onRulerMove,
  onRulerUp,
  toggleLoop,
  clearLoop,
} = useTimelineSelection({
  duration: playback.duration,
  snapTime,
  isLocked: recordingLocked,
  onSeek: (fraction) => seekToFraction(fraction),
});

const selectedTrack = computed(
  () => workspaceTracks.value.find((track) => track.id === selectedTrackId.value) ?? null
);

const isProcessing = computed(
  () =>
    currentJob.value?.status === "queued" ||
    currentJob.value?.status === "running" ||
    project.value?.status === "processing"
);

const workspaceNotice = computed(() => {
  if (isProcessing.value)
    return `${separationEngineLabel(currentJob.value?.model)} is processing this project. The original mix remains available.`;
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

const keyLabel = computed(() => {
  const key = originalKey.value;
  if (!key) return "C";
  // Without a working shifter the audio stays in the original key: do not claim a transpose.
  return pitchUnavailable.value ? key : formatKeyLabel(key, pitchOffset.value);
});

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

function setTimelineViewport(element: Element | null) {
  timelineViewport.value = element instanceof HTMLElement ? element : null;
}

async function loadProject() {
  tempoAnalysisController?.abort();
  tempoAnalysisController = null;
  tempoAnalysisLoading.value = false;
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
  trackChords.reset();
  chordPanelTrackId.value = null;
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
    void trackChords.hydrate(signal).catch(() => undefined);
    currentJob.value = selectedJob;
    originalKey.value = details.originalKey;
    pitchOffset.value = details.pitchOffset;
    setLastSaved({ originalKey: details.originalKey, pitchOffset: details.pitchOffset });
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
    void startExportPoll();
    void timeline.load(signal);
    void loadTracksWithConcurrency(workspaceTracks.value, signal, version);
  } catch (caught) {
    if (signal.aborted || version !== requestVersion) return;
    loadState.value = "error";
    projectError.value = errorMessage(caught, "Unable to load this project.");
  }
}

function controlsFor(trackId: string) {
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
  pitchShift.setPan(trackId, controlsFor(trackId).pan);
}

function setTrackPan(trackId: string, value: number) {
  playback.setPan(trackId, value);
  pitchShift.setPan(trackId, value);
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
  trackChords.remove(track.id);
  if (chordPanelTrackId.value === track.id) chordPanelTrackId.value = null;
}

function onTrackEnded(trackId: string) {
  if (playback.controls.value.find((control) => control.available)?.id === trackId)
    playback.pause();
}

function onTrackSeek(trackId: string, fraction: number) {
  selectedTrackId.value = trackId;
  seekToFraction(fraction);
}

function seekBy(delta: number) {
  if (recordingLocked.value) return;
  playback.seek(playback.currentTime.value + delta);
}

function onTransportSeek(time: number) {
  if (recordingLocked.value) return;
  playback.seek(time);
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

watch([originalKey, pitchOffset], schedulePlaybackPreferencesSave);

watch(
  () => [route.params.projectId, route.query.jobId] as const,
  () => void loadProject(),
  { immediate: true }
);

onBeforeUnmount(() => {
  stopExportPoll();
  tempoAnalysisController?.abort();
  disposeRecording();
  requestVersion += 1;
  requestController?.abort();
  disposeTimeline();
  clearPendingPersistence();
  trackChords.reset();
  releaseAllObjectUrls();
  disposePlayback();
});
</script>

<template>
  <div ref="workspaceRoot" class="flex h-full min-h-0 flex-col overflow-hidden">
    <WorkspaceToolbar
      v-model:bpm="bpm"
      v-model:grid-unit="gridUnit"
      v-model:snap-enabled="snapEnabled"
      v-model:time-signature="timeSignature"
      :grid-marks="gridMarks"
      :load-state="loadState"
      :loop-end="loopEnd"
      :loop-start="loopStart"
      :model-notice="modelNotice"
      :pitch-notice="pitchNotice"
      :playback-save-notice="playbackSaveNotice"
      :project="project"
      :click-settings="timeline.clickSettings.value"
      :timeline-error="timeline.error.value"
      :timeline-notice="timeline.notice.value"
      :timeline-saving="timeline.saving.value"
      :tempo-analysis-loading="tempoAnalysisLoading"
      :tempo-analysis-error="tempoAnalysisError"
      :tempo-analysis-notice="tempoAnalysisNotice"
      :workspace-notice="workspaceNotice"
      :zoom="zoom"
      @clear-loop="clearLoop"
      @create-tempo-analysis="createTempoAnalysis()"
      @reload="loadProject"
      @save-timeline="void timeline.saveSettings()"
      @update:click-settings="(value) => (timeline.clickSettings.value = value)"
      @update:zoom="(value) => (zoom = value)"
    />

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
      <div class="flex min-h-0 flex-1 items-stretch overflow-hidden">
        <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <WorkspaceTimelinePanel
            :chord-panel-track-id="chordPanelTrackId"
            :chord-state-for="trackChords.stateFor"
            :controls-for="controlsFor"
            :current-time="playback.currentTime.value"
            :downloading-track-id="downloadingTrackId"
            :duration-ms="Math.round(playback.duration.value * 1000)"
            :global-selection="globalSelection"
            :grid-marks="gridMarks"
            :guide-cues="timeline.guideCues.value"
            :markers="timeline.markers.value"
            :selected-track-id="selectedTrackId"
            :timeline-loading="timeline.loading.value"
            :timeline-scroll="timelineScroll"
            :timeline-width-px="timelineWidthPx"
            :tracks="workspaceTracks"
            :viewport-ref="setTimelineViewport"
            @add-marker="(ms) => void timeline.addMarkerAt(ms)"
            @audio-element="(track, element) => setAudioElement(track.id, element)"
            @cue-move="(id, ms) => void timeline.moveGuideCue(id, ms)"
            @close-chords="closeTrackChords"
            @delete="deleteTrack"
            @download="downloadTrack"
            @ended="(track) => onTrackEnded(track.id)"
            @marker-move="(id, ms) => void timeline.moveMarker(id, ms)"
            @media-error="handleTrackFailure"
            @media-ready="handleTrackMediaReady"
            @metadata="(track, duration) => playback.setDuration(track.id, duration)"
            @mute="(track) => playback.toggleMute(track.id)"
            @pan="(track, value) => setTrackPan(track.id, value)"
            @reanalyze-chords="reanalyzeTrackChords"
            @rename="renameRecordedTrack"
            @retry="retryTrackAudio"
            @ruler-down="onRulerDown"
            @ruler-move="onRulerMove"
            @ruler-up="onRulerUp"
            @scroll="updateTimelineScroll"
            @scroll-timeline="scrollTimeline"
            @seek="(track, fraction) => onTrackSeek(track.id, fraction)"
            @select="(track) => (selectedTrackId = track.id)"
            @select-commit="commitSelection"
            @select-move="extendSelection"
            @select-start="beginSelection"
            @solo="(track) => playback.toggleSolo(track.id)"
            @time-update="(track, time) => playback.updateFromTrack(track.id, time)"
            @view-chords="openTrackChords"
            @volume="(track, value) => playback.setVolume(track.id, value)"
          />
        </div>
        <LyricsPanel
          :chord-segments="lyricsChordData.segments"
          :chord-source-label="lyricsChordData.label"
          :current-time="playback.currentTime.value"
          :open="lyricsPanelOpen"
          :project-id="project.id"
          :source-file-id="project.sourceFileId"
          @close="lyricsPanelOpen = false"
          @open="lyricsPanelOpen = true"
          @request-chords="requestLyricsChords"
        />
      </div>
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
      :can-redetect-key="canRedetectKey"
      :current-time="playback.currentTime.value"
      :duration="playback.duration.value"
      :error="playback.error.value"
      :grid-unit="gridUnit"
      :is-playing="playback.isPlaying.value"
      :key-label="keyLabel"
      :key-detection-busy="keyDetectionBusy"
      :key-detection-error="keyDetectionError"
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
      @redetect-key="redetectOriginalKey"
      @reset-pitch="resetPitch"
      @rewind="seekBy(-5)"
      @seek="onTransportSeek"
      @toggle-loop="toggleLoop"
    />

    <section v-if="project" class="m-3 rounded-2xl border border-line bg-panel p-4 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted"> Export </span>
          <BaseButton
            v-if="!exportJob && !exportLoading"
            :disabled="!workspaceTracks.some((track) => track.kind === 'stem')"
            variant="primary"
            type="button"
            @click="createExport"
          >
            Export ZIP
          </BaseButton>
          <span v-else-if="exportLoading" class="flex items-center gap-2 text-xs text-muted">
            <SkeletonBlock class="size-4 rounded-full" />
            <span>Rendering export…</span>
          </span>
          <span v-else-if="exportJob" class="text-xs text-muted">
            Export job {{ exportJob.id.slice(0, 8) }}…
          </span>
        </div>
        <div class="flex items-center gap-2">
          <span v-if="exportError" class="text-xs text-rose-200" role="alert">
            {{ exportError }}
          </span>
          <span v-else-if="exportNotice" class="text-xs text-emerald-100">
            {{ exportNotice }}
          </span>
          <BaseButton v-if="exportUrl" variant="secondary" type="button" @click="downloadExport">
            Download ZIP
          </BaseButton>
          <span v-if="exportSummary?.expired" class="text-xs text-rose-200">
            Export expired. Create a new export.
          </span>
        </div>
      </div>
    </section>
  </div>
</template>
