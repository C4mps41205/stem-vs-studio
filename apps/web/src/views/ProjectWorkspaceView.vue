<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRoute } from "vue-router";
import AudioTrackRow from "../components/workspace/AudioTrackRow.vue";
import PlaybackTransport from "../components/workspace/PlaybackTransport.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import { ApiError, errorMessage } from "../services/api";
import { downloadAudioFile, getFileMediaUrl, getFileWaveform } from "../services/audio-media";
import { createSynchronizedPlayback, type TrackPlaybackControls } from "../services/audio-playback";
import { getProjectDetails, type ProjectDetails } from "../services/projects";
import {
  getSeparationJob,
  listProjectSeparationJobs,
  SEPARATION_MODELS,
  type SeparationJob
} from "../services/separation";
import { createWorkspaceTracks, type WorkspaceTrack } from "../services/workspace";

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
const playback = createSynchronizedPlayback();
let requestVersion = 0;
let requestController: AbortController | null = null;
let timelineResizeObserver: ResizeObserver | null = null;

const modelLabel = computed(
  () => SEPARATION_MODELS.find((model) => model.value === currentJob.value?.model)?.label ?? null
);
const isProcessing = computed(
  () => currentJob.value?.status === "queued" || currentJob.value?.status === "running" || project.value?.status === "processing"
);
const workspaceNotice = computed(() => {
  if (isProcessing.value) return "Spleeter is processing this project. The original mix remains available.";
  if (currentJob.value?.status === "failed") {
    return currentJob.value.errorMessage || "The latest separation failed. The original mix is still available.";
  }
  if (!workspaceTracks.value.some((track) => track.kind === "stem")) {
    return "No stems are available yet. They will appear here after a separation succeeds.";
  }
  return "";
});

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function findCurrentJob(jobs: SeparationJob[]): { selected: SeparationJob | null; latest: SeparationJob | null } {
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
    canScrollRight: viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1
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
    behavior: "smooth"
  });
}

async function loadTrackMedia(track: WorkspaceTrack, signal: AbortSignal, version: number) {
  if (!track.fileId) return;
  track.mediaState = "loading";
  track.mediaError = null;
  track.waveformState = "loading";
  track.waveformError = null;
  track.downloadError = null;
  playback.setTrackAvailable(track.id, false);

  const stillCurrent = () => !signal.aborted && version === requestVersion;
  const mediaTask = getFileMediaUrl(track.fileId, signal).then(
    (media) => {
      if (!stillCurrent()) return;
      track.mediaUrl = media.url;
      track.mediaState = "ready";
      playback.setTrackAvailable(track.id, true);
    },
    (caught: unknown) => {
      if (!stillCurrent() || isAbortError(caught)) return;
      track.mediaState = caught instanceof ApiError && caught.status === 404 ? "unavailable" : "error";
      track.mediaError = errorMessage(caught, "Audio could not be loaded.");
      playback.setTrackAvailable(track.id, false);
    }
  );
  const waveformTask = getFileWaveform(track.fileId, signal).then(
    (waveform) => {
      if (!stillCurrent()) return;
      track.waveform = waveform;
      track.waveformState = "ready";
    },
    (caught: unknown) => {
      if (!stillCurrent() || isAbortError(caught)) return;
      track.waveformState = caught instanceof ApiError && caught.status === 404 ? "unavailable" : "error";
      track.waveformError = errorMessage(caught, "Waveform data could not be loaded.");
    }
  );

  await Promise.all([mediaTask, waveformTask]);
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
  project.value = null;
  currentJob.value = null;
  workspaceTracks.value = [];
  selectedTrackId.value = null;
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
          modelNotice.value = "The latest attempt failed. Showing the most recent successful separation.";
        }
      }
      if (selectedJob && !selectedJob.model) {
        modelNotice.value = "The selected separation model could not be verified. Only the original mix is shown.";
      } else if (selectedJob?.status === "succeeded" && selectedJob.stems.length === 0) {
        modelNotice.value = "The completed separation returned no stem metadata. Only the original mix is shown.";
      }
    } catch (caught) {
      if (signal.aborted || version !== requestVersion) return;
      modelNotice.value = `Separation details could not be loaded: ${errorMessage(caught, "the job service is unavailable.")}`;
    }

    if (signal.aborted || version !== requestVersion) return;
    project.value = details;
    currentJob.value = selectedJob;
    workspaceTracks.value = createWorkspaceTracks(details, selectedJob);
    selectedTrackId.value = workspaceTracks.value[0]?.id ?? null;
    playback.configure(workspaceTracks.value.map((track) => track.id));
    loadState.value = "ready";

    await nextTick();
    observeTimelineViewport();
    void Promise.all(
      workspaceTracks.value.map((track) => loadTrackMedia(track, signal, version))
    );
  } catch (caught) {
    if (signal.aborted || version !== requestVersion) return;
    loadState.value = "error";
    projectError.value = errorMessage(caught, "Unable to load this project.");
  }
}

function controlsFor(trackId: string): TrackPlaybackControls {
  return playback.getControl(trackId) ?? {
    id: trackId,
    available: false,
    muted: false,
    solo: false,
    volume: 0.8
  };
}

function setAudioElement(trackId: string, element: HTMLAudioElement | null) {
  playback.setAudioElement(trackId, element);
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
  if (playback.controls.value.find((control) => control.available)?.id === trackId) playback.pause();
}

watch(
  () => [route.params.projectId, route.query.jobId] as const,
  () => void loadProject(),
  { immediate: true }
);

onBeforeUnmount(() => {
  requestVersion += 1;
  requestController?.abort();
  timelineResizeObserver?.disconnect();
  playback.pause();
});
</script>

<template>
  <div class="min-h-screen bg-canvas text-primary">
    <header class="border-b border-line bg-panel/70 px-4 py-4 sm:px-8">
      <div class="mx-auto flex max-w-screen-2xl items-center justify-between gap-4">
        <div class="flex min-w-0 items-center gap-3">
          <RouterLink
            aria-label="Back to project library"
            class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent font-bold text-canvas no-underline"
            :to="{ name: 'library' }"
          >
            SV
          </RouterLink>
          <div class="min-w-0">
            <p class="text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">Stem VS Studio</p>
            <p class="truncate text-sm font-medium text-muted">{{ project?.name || "Project workspace" }}</p>
          </div>
        </div>
        <RouterLink
          class="min-h-11 rounded-lg border border-line px-4 py-3 text-sm font-semibold text-muted no-underline transition-colors hover:border-accent/50 hover:text-primary"
          :to="{ name: 'library' }"
        >
          Back to library
        </RouterLink>
      </div>
    </header>

    <main class="mx-auto w-full max-w-screen-2xl px-4 pb-32 pt-7 sm:px-8 sm:pt-10">
      <section v-if="loadState === 'loading'" aria-live="polite" class="rounded-2xl border border-line bg-panel p-6">
        <StatusBadge label="Loading project" status="running" />
        <p class="mt-4 text-sm text-muted">Project details and audio tracks are loading.</p>
      </section>

      <section v-else-if="loadState === 'error'" class="rounded-2xl border border-line bg-panel p-6 sm:p-8">
        <p class="text-sm text-rose-200" role="alert">{{ projectError }}</p>
        <BaseButton class="mt-5" type="button" variant="secondary" @click="loadProject">Try again</BaseButton>
      </section>

      <template v-else-if="project">
        <header class="flex flex-col gap-5 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div class="min-w-0">
            <p class="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Spleeter playback workspace</p>
            <h1 class="mt-3 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{{ project.name }}</h1>
            <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
              <span>{{ modelLabel ? `Spleeter ${modelLabel}` : "Original mix" }}</span>
              <span>Created {{ new Date(project.createdAt).toLocaleDateString("en") }}</span>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-3">
            <StatusBadge :status="project.status" />
            <BaseButton :to="'/separate'" variant="primary">Separate another song</BaseButton>
          </div>
        </header>

        <p v-if="modelNotice" class="mt-5 rounded-xl border border-amber-300/20 bg-amber-200/5 px-4 py-3 text-sm text-amber-100" role="status">
          {{ modelNotice }}
        </p>
        <p v-if="workspaceNotice" class="mt-5 rounded-xl border border-line bg-panel px-4 py-3 text-sm text-muted" role="status">
          {{ workspaceNotice }}
        </p>

        <section aria-label="Audio tracks" class="mt-6 overflow-hidden rounded-2xl border border-line bg-panel shadow-xl shadow-black/10">
          <div class="flex flex-col gap-3 border-b border-line bg-panel-raised/60 px-4 py-4 sm:px-5">
            <div>
              <p class="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Multitrack session</p>
              <h2 class="mt-1 text-base font-semibold">Aligned audio</h2>
            </div>
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p class="text-xs text-muted">{{ workspaceTracks.length }} {{ workspaceTracks.length === 1 ? "track" : "tracks" }} · source and available stems</p>
              <div v-if="timelineScroll.canScrollLeft || timelineScroll.canScrollRight" class="flex items-center gap-2 self-end sm:self-auto">
                <span class="mr-1 text-xs text-muted">Move timeline</span>
                <button
                  aria-label="Scroll timeline left"
                  class="flex size-10 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:border-accent/50 hover:text-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
                  :disabled="!timelineScroll.canScrollLeft"
                  type="button"
                  @click="scrollTimeline(-1)"
                >
                  <svg aria-hidden="true" class="size-4" fill="none" viewBox="0 0 24 24">
                    <path d="m14 6-6 6 6 6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" />
                  </svg>
                </button>
                <button
                  aria-label="Scroll timeline right"
                  class="flex size-10 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:border-accent/50 hover:text-primary focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
                  :disabled="!timelineScroll.canScrollRight"
                  type="button"
                  @click="scrollTimeline(1)"
                >
                  <svg aria-hidden="true" class="size-4" fill="none" viewBox="0 0 24 24">
                    <path d="m10 6 6 6-6 6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" />
                  </svg>
                </button>
              </div>
            </div>
          </div>

          <div
            ref="timelineViewport"
            aria-describedby="timeline-scroll-help"
            aria-label="Scrollable audio timeline"
            class="touch-pan-x overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            role="region"
            tabindex="0"
            @scroll="updateTimelineScroll"
          >
            <div class="min-w-[54rem]">
              <div class="grid grid-cols-[15rem_minmax(0,1fr)] bg-panel-raised/30">
                <p class="sticky left-0 z-10 border-r border-line bg-panel-raised px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Tracks</p>
                <div class="relative h-10" aria-label="Time ruler" role="group">
                  <span
                    v-for="mark in 5"
                    :key="mark"
                    class="absolute top-0 flex h-full -translate-x-1/2 items-center border-l border-line pl-2 text-[10px] tabular-nums text-muted first:translate-x-0"
                    :style="{ left: `${((mark - 1) / 4) * 100}%` }"
                  >
                    {{ Math.floor((playback.duration.value * (mark - 1)) / 4 / 60) }}:{{ String(Math.floor((playback.duration.value * (mark - 1)) / 4) % 60).padStart(2, "0") }}
                  </span>
                </div>
              </div>

              <AudioTrackRow
                v-for="track in workspaceTracks"
                :key="track.id"
                :current-time="playback.currentTime.value"
                :download-busy="downloadingTrackId === track.id"
                :duration="playback.duration.value"
                :muted="controlsFor(track.id).muted"
                :selected="selectedTrackId === track.id"
                :solo="controlsFor(track.id).solo"
                :track="track"
                :volume="controlsFor(track.id).volume"
                @audio-element="setAudioElement(track.id, $event)"
                @download="downloadTrack(track)"
                @ended="onTrackEnded(track.id)"
                @media-error="handleTrackFailure(track)"
                @metadata="playback.setDuration(track.id, $event)"
                @mute="playback.toggleMute(track.id)"
                @retry="retryTrack(track)"
                @select="selectedTrackId = track.id"
                @solo="playback.toggleSolo(track.id)"
                @time-update="playback.updateFromTrack(track.id, $event)"
                @volume="playback.setVolume(track.id, $event)"
              />
            </div>
          </div>
        </section>

        <p id="timeline-scroll-help" class="mt-2 text-xs text-muted">
          On smaller screens, swipe the timeline or use its arrow controls to move between tracks.
        </p>
        <p class="mt-3 text-xs leading-5 text-muted">
          Play, seek, mute, solo, and adjust each track independently. Missing waveform data does not prevent audio playback.
        </p>
      </template>
    </main>

    <PlaybackTransport
      v-if="loadState === 'ready'"
      :current-time="playback.currentTime.value"
      :duration="playback.duration.value"
      :error="playback.error.value"
      :is-playing="playback.isPlaying.value"
      :can-play="playback.controls.value.some((control) => control.available)"
      @pause="playback.pause()"
      @play="playback.play()"
      @seek="playback.seek($event)"
    />
  </div>
</template>
