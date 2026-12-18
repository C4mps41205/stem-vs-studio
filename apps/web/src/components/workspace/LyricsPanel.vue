<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import BaseButton from "../ui/BaseButton.vue";
import StatusBadge from "../ui/StatusBadge.vue";
import { ApiError, errorMessage } from "../../services/api";
import {
  getProjectLyrics,
  pollLyricsJob,
  saveProjectLyrics,
  transcribeProjectLyrics,
  type LyricsDocument,
  type LyricsJobStatus
} from "../../services/lyrics";

const props = defineProps<{
  projectId: string;
  open: boolean;
}>();

const emit = defineEmits<{
  open: [];
  close: [];
}>();

const MIN_WIDTH = 280;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 360;
const MAX_CONTENT_LENGTH = 50_000;

const panelRef = ref<HTMLElement | null>(null);
const width = ref(DEFAULT_WIDTH);
const dragState = ref<{ pointerId: number | undefined; startX: number; startWidth: number } | null>(null);

const lyrics = ref<LyricsDocument | null>(null);
const loadState = ref<"idle" | "loading" | "ready" | "error">("idle");
const loadError = ref("");
const draft = ref("");
const saving = ref(false);
const saveError = ref("");
const saveNotice = ref("");

const jobId = ref<string | null>(null);
const jobStatus = ref<LyricsJobStatus | null>(null);
const jobBusy = ref(false);
const jobError = ref("");
const jobNotice = ref("");

let loadController: AbortController | null = null;
let pollController: AbortController | null = null;
let saveController: AbortController | null = null;
let stateGeneration = 0;
let previouslyFocused: HTMLElement | null = null;

const isDirty = computed(() => lyrics.value !== null && draft.value !== lyrics.value.content);
const canSave = computed(() => lyrics.value !== null && !saving.value && isDirty.value);
const lyricsEmpty = computed(
  () => lyrics.value !== null && !lyrics.value.content.trim() && lyrics.value.segments.length === 0
);
const jobBadgeStatus = computed(() => jobStatus.value ?? "idle");
const jobBadgeLabel = computed(() => {
  switch (jobStatus.value) {
    case "queued":
      return "Transcription queued";
    case "running":
      return "Transcribing";
    case "succeeded":
      return "Transcription complete";
    case "failed":
      return "Transcription failed";
    default:
      return "";
  }
});

function clampWidth(value: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));
}

function resizeBy(delta: number) {
  width.value = clampWidth(width.value + delta);
}

function onResizeStart(event: PointerEvent) {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  dragState.value = { pointerId: event.pointerId, startX: event.clientX, startWidth: width.value };
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture?.(event.pointerId);
  document.body.style.userSelect = "none";
}

function onResizeMove(event: PointerEvent) {
  const state = dragState.value;
  if (!state || state.pointerId !== event.pointerId) return;
  width.value = clampWidth(state.startWidth + (state.startX - event.clientX));
}

function onResizeEnd(event: PointerEvent) {
  const state = dragState.value;
  if (!state || state.pointerId !== event.pointerId) return;
  const handle = event.currentTarget as HTMLElement;
  if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
  finishResize();
}

function finishResize() {
  dragState.value = null;
  document.body.style.userSelect = "";
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function hasReplaceableLyrics(): boolean {
  const current = lyrics.value;
  return (
    current !== null &&
    current.source === "manual" &&
    (current.content.trim().length > 0 || current.segments.length > 0)
  );
}

function confirmDiscardEdits(): boolean {
  return window.confirm(
    "You have unsaved lyrics edits. Loading the transcription result will discard them. Continue?"
  );
}

function confirmStartTranscription(): boolean {
  if (isDirty.value) {
    return window.confirm(
      "You have unsaved lyrics edits. Transcribing with AI will replace the lyrics and discard your edits. Continue?"
    );
  }
  if (hasReplaceableLyrics()) {
    return window.confirm(
      "Transcribing with AI will replace the existing lyrics and timed segments. Continue?"
    );
  }
  return true;
}

async function loadLyrics() {
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  loadState.value = "loading";
  loadError.value = "";

  try {
    const lyricsDocument = await getProjectLyrics(props.projectId, controller.signal);
    if (controller.signal.aborted) return;
    lyrics.value = lyricsDocument;
    draft.value = lyricsDocument.content;
    loadState.value = "ready";
  } catch (caught) {
    if (isAbortError(caught) || controller.signal.aborted) return;
    loadState.value = "error";
    loadError.value = errorMessage(caught, "Lyrics could not be loaded.");
  } finally {
    if (loadController === controller) loadController = null;
  }
}

async function save() {
  if (!canSave.value || !lyrics.value) return;
  const generation = stateGeneration;
  const controller = new AbortController();
  saveController?.abort();
  saveController = controller;
  saving.value = true;
  saveError.value = "";
  saveNotice.value = "";
  try {
    const current = lyrics.value;
    // PUT /lyrics replaces the whole document: send the loaded timed segments back so
    // editing the text does not silently wipe the AI transcription segments.
    const saved = await saveProjectLyrics(
      props.projectId,
      {
        content: draft.value,
        ...(current.language ? { language: current.language } : {}),
        ...(current.segments.length ? { segments: current.segments } : {})
      },
      controller.signal
    );
    if (generation !== stateGeneration || controller.signal.aborted) return;
    lyrics.value = saved;
    draft.value = saved.content;
    saveNotice.value = saved.segments.length
      ? "Lyrics saved. Timed segments were kept."
      : "Lyrics saved.";
  } catch (caught) {
    if (isAbortError(caught) || controller.signal.aborted || generation !== stateGeneration) return;
    saveError.value = errorMessage(caught, "The lyrics could not be saved.");
  } finally {
    if (saveController === controller) {
      saveController = null;
      saving.value = false;
    }
  }
}

function handleJobError(caught: unknown) {
  if (isAbortError(caught)) return;
  if (caught instanceof ApiError && caught.code === "active_job_exists") {
    jobError.value =
      "A transcription is already queued or running for your account. Wait for it to finish, then try again.";
    return;
  }
  jobError.value = errorMessage(caught, "The AI transcription could not be completed.");
}

async function followJob(id: string, controller: AbortController) {
  const generation = stateGeneration;
  const finished = await pollLyricsJob(id, {
    signal: controller.signal,
    onUpdate: (job) => {
      jobStatus.value = job.status;
    }
  });
  if (generation !== stateGeneration) return;

  if (finished.status === "succeeded") {
    jobId.value = null;
    jobStatus.value = "succeeded";
    if (isDirty.value && !confirmDiscardEdits()) {
      jobNotice.value = "Transcription complete. New lyrics were not loaded to keep your unsaved edits.";
      return;
    }
    jobNotice.value = "Transcription complete. Refreshing lyrics…";
    await loadLyrics();
    jobNotice.value =
      loadState.value === "ready"
        ? "Transcription complete. Lyrics updated."
        : "Transcription complete, but the lyrics could not be refreshed.";
    return;
  }

  jobId.value = null;
  jobStatus.value = "failed";
  jobError.value = finished.errorMessage || "The AI transcription failed. Try again.";
}

async function startTranscription() {
  if (jobBusy.value) return;
  if (!confirmStartTranscription()) return;
  jobBusy.value = true;
  jobError.value = "";
  jobNotice.value = "";
  const controller = new AbortController();
  pollController?.abort();
  pollController = controller;

  try {
    const job = await transcribeProjectLyrics(props.projectId, controller.signal);
    jobId.value = job.id;
    jobStatus.value = job.status;
    await followJob(job.id, controller);
  } catch (caught) {
    handleJobError(caught);
  } finally {
    if (pollController === controller) {
      pollController = null;
      jobBusy.value = false;
    }
  }
}

async function resumeJob() {
  if (!jobId.value || jobBusy.value) return;
  jobBusy.value = true;
  jobError.value = "";
  const controller = new AbortController();
  pollController = controller;
  const id = jobId.value;

  try {
    await followJob(id, controller);
  } catch (caught) {
    handleJobError(caught);
  } finally {
    if (pollController === controller) {
      pollController = null;
      jobBusy.value = false;
    }
  }
}

function cancelActiveWork() {
  loadController?.abort();
  loadController = null;
  pollController?.abort();
  pollController = null;
  jobBusy.value = false;
  if (loadState.value === "loading") loadState.value = "idle";
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  event.preventDefault();
  emit("close");
}

function restoreFocus() {
  const target = previouslyFocused;
  previouslyFocused = null;
  if (target?.isConnected) target.focus();
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      document.addEventListener("keydown", onDocumentKeydown);
      void nextTick(() => panelRef.value?.focus());
      if (loadState.value === "idle" || loadState.value === "error") {
        void loadLyrics();
      } else if (jobId.value && (jobStatus.value === "queued" || jobStatus.value === "running")) {
        void resumeJob();
      }
      return;
    }

    document.removeEventListener("keydown", onDocumentKeydown);
    cancelActiveWork();
    finishResize();
    if (wasOpen) restoreFocus();
  },
  { immediate: true }
);

watch(
  () => props.projectId,
  () => {
    stateGeneration += 1;
    saveController?.abort();
    saveController = null;
    cancelActiveWork();
    lyrics.value = null;
    loadState.value = "idle";
    loadError.value = "";
    draft.value = "";
    saving.value = false;
    saveError.value = "";
    saveNotice.value = "";
    jobId.value = null;
    jobStatus.value = null;
    jobError.value = "";
    jobNotice.value = "";
    if (props.open) void loadLyrics();
  }
);

onBeforeUnmount(() => {
  saveController?.abort();
  saveController = null;
  cancelActiveWork();
  document.removeEventListener("keydown", onDocumentKeydown);
  finishResize();
});
</script>

<template>
  <aside
    ref="panelRef"
    aria-label="Project lyrics"
    class="relative flex min-h-0 max-w-[85vw] shrink-0 flex-col border-l border-line bg-panel/70 outline-none"
    :class="open ? '' : 'w-11'"
    :style="open ? { width: `${width}px` } : undefined"
    tabindex="-1"
  >
    <template v-if="open">
      <div
        aria-label="Resize lyrics panel"
        aria-orientation="vertical"
        :aria-valuemax="MAX_WIDTH"
        :aria-valuemin="MIN_WIDTH"
        :aria-valuenow="width"
        class="absolute inset-y-0 -left-1 z-20 w-3 cursor-col-resize touch-none select-none focus-visible:outline-2 focus-visible:outline-accent"
        role="separator"
        tabindex="0"
        title="Drag to resize"
        @keydown.left.prevent="resizeBy(24)"
        @keydown.right.prevent="resizeBy(-24)"
        @lostpointercapture="onResizeEnd"
        @pointercancel="onResizeEnd"
        @pointerdown="onResizeStart"
        @pointermove="onResizeMove"
        @pointerup="onResizeEnd"
      >
        <span
          aria-hidden="true"
          class="absolute inset-y-0 left-1 w-0.5 rounded bg-line transition-colors hover:bg-accent"
        />
      </div>

      <header class="flex items-start justify-between gap-2 border-b border-line px-3 py-2.5">
        <div class="min-w-0">
          <h2 class="text-sm font-semibold text-primary">Lyrics</h2>
          <div v-if="lyrics" class="mt-1 flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
              :class="
                lyrics.source === 'ai'
                  ? 'border-accent/40 bg-accent/10 text-accent'
                  : 'border-line bg-panel-raised text-muted'
              "
            >
              {{ lyrics.source === "ai" ? "AI" : "Manual" }}
            </span>
            <span v-if="lyrics.language" class="text-[10px] uppercase tracking-wider text-muted">
              Language: {{ lyrics.language }}
            </span>
          </div>
        </div>
        <button
          aria-label="Close lyrics panel"
          class="flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-panel-raised hover:text-primary"
          type="button"
          @click="emit('close')"
        >
          <i aria-hidden="true" class="fa-solid fa-xmark text-base" />
        </button>
      </header>

      <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div v-if="loadState === 'loading'" class="space-y-2" data-testid="lyrics-skeleton">
          <p class="sr-only" role="status">Loading lyrics…</p>
          <div aria-hidden="true" class="h-4 w-2/3 animate-pulse rounded bg-panel-raised" />
          <div aria-hidden="true" class="h-24 w-full animate-pulse rounded-lg bg-panel-raised" />
          <div aria-hidden="true" class="h-4 w-1/2 animate-pulse rounded bg-panel-raised" />
        </div>

        <div
          v-else-if="loadState === 'error'"
          class="rounded-lg border border-rose-300/20 bg-rose-300/5 p-3"
        >
          <p class="text-xs text-rose-200" role="alert">{{ loadError }}</p>
          <BaseButton class="mt-2" type="button" variant="secondary" @click="loadLyrics">
            Retry
          </BaseButton>
        </div>

        <template v-else-if="lyrics">
          <p
            v-if="lyricsEmpty"
            class="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted"
          >
            No lyrics yet. Type them below or transcribe with AI.
          </p>

          <form class="space-y-2" @submit.prevent="save">
            <label class="block text-[11px] font-semibold uppercase tracking-wider text-muted" for="project-lyrics-content">
              Lyrics text
            </label>
            <textarea
              id="project-lyrics-content"
              v-model="draft"
              class="min-h-32 w-full resize-y rounded-lg border border-line bg-canvas px-2.5 py-2 text-sm text-primary placeholder:text-muted/60 focus-visible:outline-2 focus-visible:outline-accent"
              :maxlength="MAX_CONTENT_LENGTH"
              placeholder="Type or paste the lyrics…"
            />
            <div class="flex flex-wrap items-center gap-2">
              <BaseButton type="submit" variant="primary" :disabled="!canSave">
                {{ saving ? "Saving…" : "Save" }}
              </BaseButton>
              <BaseButton type="button" :disabled="jobBusy" @click="startTranscription">
                <i aria-hidden="true" class="fa-solid fa-wand-magic-sparkles" />
                {{ jobBusy ? "Transcribing…" : "Transcribe with AI" }}
              </BaseButton>
            </div>
          </form>

          <p v-if="saveNotice" class="text-xs text-emerald-200" role="status">{{ saveNotice }}</p>
          <p v-if="saveError" class="text-xs text-rose-200" role="alert">{{ saveError }}</p>

          <div aria-atomic="true" aria-live="polite" class="space-y-1.5">
            <div v-if="jobStatus" class="flex flex-wrap items-center gap-2">
              <StatusBadge :label="jobBadgeLabel" :status="jobBadgeStatus" />
            </div>
            <p v-if="jobError" class="text-xs text-rose-200" role="alert">{{ jobError }}</p>
            <p v-else-if="jobNotice" class="text-xs text-emerald-200">{{ jobNotice }}</p>
          </div>

          <section v-if="lyrics.segments.length" aria-labelledby="lyrics-segments-heading" class="space-y-1.5">
            <h3 id="lyrics-segments-heading" class="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Timed segments
            </h3>
            <ol class="space-y-1">
              <li
                v-for="(segment, index) in lyrics.segments"
                :key="`${segment.startMs}-${index}`"
                class="flex gap-2 rounded-md border border-line/70 bg-panel-raised/40 px-2 py-1.5"
              >
                <span class="shrink-0 pt-0.5 font-mono text-[10px] tabular-nums text-accent">
                  {{ formatTimestamp(segment.startMs) }}
                </span>
                <span class="min-w-0 text-xs text-muted">{{ segment.text }}</span>
              </li>
            </ol>
          </section>
        </template>
      </div>
    </template>

    <div v-else class="flex h-full flex-col items-center py-3">
      <button
        aria-label="Open lyrics panel"
        class="flex min-h-11 w-full flex-1 flex-col items-center gap-2 rounded-md text-muted transition-colors hover:bg-panel-raised hover:text-primary"
        type="button"
        @click="emit('open')"
      >
        <i aria-hidden="true" class="fa-solid fa-music mt-1 text-base" />
        <span class="text-[10px] font-semibold uppercase tracking-[0.2em] [writing-mode:vertical-rl]">Lyrics</span>
      </button>
    </div>
  </aside>
</template>
