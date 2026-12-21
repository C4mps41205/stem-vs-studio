<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import BaseButton from "../ui/BaseButton.vue";
import SkeletonBlock from "../ui/SkeletonBlock.vue";
import ChordInspector from "./ChordInspector.vue";
import { ApiError, errorMessage } from "../../services/api";
import type { ChordEvent } from "../../services/chord-analysis";
import {
  getLyricsJob,
  getProjectLyrics,
  pollLyricsJob,
  transcribeProjectLyrics,
  type LyricsDocument,
  type LyricsJobStatus,
  type LyricsSegment,
} from "../../services/lyrics";

const props = defineProps<{
  projectId: string;
  sourceFileId: string | null;
  chordSegments: ChordEvent[];
  chordSourceLabel?: string | null;
  currentTime: number;
  open: boolean;
}>();

const emit = defineEmits<{ open: []; close: []; "request-chords": [] }>();

const MIN_WIDTH = 320;
const MAX_WIDTH = 640;
const DEFAULT_WIDTH = 420;

const panelRef = ref<HTMLElement | null>(null);
const scrollRef = ref<HTMLElement | null>(null);
const width = ref(DEFAULT_WIDTH);
const dragState = ref<{ pointerId: number | undefined; startX: number; startWidth: number } | null>(
  null
);

const lyrics = ref<LyricsDocument | null>(null);
const loadState = ref<"idle" | "loading" | "ready" | "error">("idle");
const loadError = ref("");
const jobId = ref<string | null>(null);
const jobStatus = ref<LyricsJobStatus | null>(null);
const jobBusy = ref(false);
const jobError = ref("");
const jobNotice = ref("");
const selectedChord = ref<string | null>(null);
const followPlayback = ref(true);
const lineElements = ref<Array<HTMLElement | undefined>>([]);

let loadController: AbortController | null = null;
let pollController: AbortController | null = null;
let generation = 0;
let autoStartedFor = "";

type LyricWord = {
  text: string;
  startMs: number;
  endMs: number;
  chords: string[];
};

type LyricLine = {
  id: string;
  startMs: number;
  endMs: number;
  words: LyricWord[];
};

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function clampWidth(value: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));
}

function onResizeStart(event: PointerEvent) {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  dragState.value = { pointerId: event.pointerId, startX: event.clientX, startWidth: width.value };
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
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
  dragState.value = null;
  document.body.style.userSelect = "";
}

function resizeBy(delta: number) {
  width.value = clampWidth(width.value + delta);
}

function hasValidLyrics(document: LyricsDocument | null): boolean {
  if (!document) return false;
  const hasContent = document.content.trim().length > 0 || document.segments.length > 0;
  if (!hasContent) return false;
  if (document.source === "manual") return true;
  return document.sourceFileId === props.sourceFileId;
}

function lineEnd(segment: LyricsSegment, next: LyricsSegment | undefined): number {
  return segment.endMs ?? next?.startMs ?? segment.startMs + 2000;
}

function findWordIndex(words: LyricWord[], chordStartMs: number): number {
  const inside = words.findIndex(
    (word) => chordStartMs >= word.startMs && chordStartMs < word.endMs
  );
  if (inside >= 0) return inside;
  const next = words.findIndex((word) => word.startMs >= chordStartMs);
  if (next >= 0) return next;
  return Math.max(0, words.length - 1);
}

function wordsForSegment(segment: LyricsSegment, endMs: number): LyricWord[] {
  if (segment.words?.length) {
    return segment.words.map((word) => ({
      text: word.text,
      startMs: word.startMs,
      endMs: word.endMs ?? word.startMs,
      chords: [],
    }));
  }
  const tokens = segment.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const duration = Math.max(1, endMs - segment.startMs);
  return tokens.map((text, index) => ({
    text,
    startMs: Math.round(segment.startMs + (duration * index) / tokens.length),
    endMs: Math.round(segment.startMs + (duration * (index + 1)) / tokens.length),
    chords: [],
  }));
}

const lines = computed<LyricLine[]>(() => {
  const segments = lyrics.value?.segments ?? [];
  const ranges = segments.map((segment, index) => ({
    startMs: segment.startMs,
    endMs: lineEnd(segment, segments[index + 1]),
  }));
  const chordsByLine = new Map<number, ChordEvent[]>();
  for (const chord of props.chordSegments) {
    let lineIndex = ranges.findIndex(
      (range) => chord.startMs >= range.startMs && chord.startMs < range.endMs
    );
    if (lineIndex < 0) lineIndex = ranges.findIndex((range) => range.startMs >= chord.startMs);
    if (lineIndex < 0) lineIndex = ranges.length - 1;
    if (lineIndex < 0) continue;
    const assigned = chordsByLine.get(lineIndex) ?? [];
    assigned.push(chord);
    chordsByLine.set(lineIndex, assigned);
  }

  return segments.map((segment, segmentIndex) => {
    const endMs = ranges[segmentIndex].endMs;
    const words = wordsForSegment(segment, endMs);
    for (const chord of chordsByLine.get(segmentIndex) ?? []) {
      if (chord.label === "N" || words.length === 0) continue;
      const index = chord.startMs <= segment.startMs ? 0 : findWordIndex(words, chord.startMs);
      words[index].chords.push(chord.label);
    }
    return {
      id: `${segment.startMs}-${segmentIndex}`,
      startMs: segment.startMs,
      endMs,
      words,
    };
  });
});

const activeLineIndex = computed(() => {
  const positionMs = Math.max(0, props.currentTime * 1000);
  for (let index = lines.value.length - 1; index >= 0; index -= 1) {
    const line = lines.value[index];
    const isLast = index === lines.value.length - 1;
    if (
      positionMs >= line.startMs &&
      (isLast ? positionMs <= line.endMs : positionMs < line.endMs)
    ) {
      return index;
    }
  }
  return -1;
});

const activeChordLabel = computed(() => {
  const positionMs = Math.max(0, props.currentTime * 1000);
  const chords = [...props.chordSegments].sort((left, right) => left.startMs - right.startMs);
  for (let index = chords.length - 1; index >= 0; index -= 1) {
    const chord = chords[index];
    if (positionMs >= chord.startMs && positionMs < chord.endMs) return chord.label;
  }
  return null;
});

const displayedChord = computed(
  () =>
    selectedChord.value ??
    (activeChordLabel.value && activeChordLabel.value !== "N" ? activeChordLabel.value : null)
);

const jobLabel = computed(() => {
  switch (jobStatus.value) {
    case "queued":
      return "Lyrics queued";
    case "running":
      return "Detecting lyrics";
    case "succeeded":
      return "Lyrics ready";
    case "failed":
      return "Lyrics failed";
    case "canceled":
      return "Lyrics canceled";
    default:
      return "";
  }
});

function setLineElement(element: unknown, index: number): void {
  lineElements.value[index] = (element as HTMLElement | null) ?? undefined;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

watch(activeLineIndex, async (index) => {
  if (index < 0 || !followPlayback.value) return;
  await nextTick();
  lineElements.value[index]?.scrollIntoView?.({
    block: "nearest",
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
});

watch(
  lines,
  () => {
    lineElements.value = [];
  },
  { deep: false }
);

async function loadLyrics(): Promise<LyricsDocument | null> {
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  loadState.value = "loading";
  loadError.value = "";
  try {
    const document = await getProjectLyrics(props.projectId, controller.signal);
    if (controller.signal.aborted) return null;
    lyrics.value = document;
    loadState.value = "ready";
    return document;
  } catch (caught) {
    if (isAbortError(caught) || controller.signal.aborted) return null;
    loadState.value = "error";
    loadError.value = errorMessage(caught, "Lyrics could not be loaded.");
    return null;
  } finally {
    if (loadController === controller) loadController = null;
  }
}

function handleJobError(caught: unknown) {
  if (isAbortError(caught)) return;
  if (caught instanceof ApiError && caught.code === "active_job_exists") {
    jobError.value = "Another audio job is already running. Wait for it to finish.";
    return;
  }
  jobError.value = errorMessage(caught, "The lyrics detection could not be completed.");
}

async function startTranscription(): Promise<void> {
  if (jobBusy.value) return;
  jobBusy.value = true;
  jobError.value = "";
  jobNotice.value = "";
  const controller = new AbortController();
  pollController?.abort();
  pollController = controller;
  const currentGeneration = generation;
  try {
    const job = await transcribeProjectLyrics(props.projectId, controller.signal);
    jobId.value = job.id;
    jobStatus.value = job.status;
    const finished = await pollLyricsJob(job.id, {
      signal: controller.signal,
      onUpdate: (update) => {
        jobStatus.value = update.status;
      },
    });
    if (currentGeneration !== generation) return;
    if (finished.status === "succeeded") {
      jobId.value = null;
      jobStatus.value = "succeeded";
      jobNotice.value = "Lyrics detected. Updating the chord sheet…";
      await loadLyrics();
      jobNotice.value = "Lyrics detected.";
      return;
    }
    jobId.value = null;
    jobStatus.value = finished.status;
    jobError.value = finished.errorMessage || "The lyrics detection failed. Try again.";
  } catch (caught) {
    if (currentGeneration !== generation) return;
    handleJobError(caught);
  } finally {
    if (pollController === controller) {
      pollController = null;
      jobBusy.value = false;
    }
  }
}

async function resumeJob(): Promise<void> {
  const id = jobId.value;
  if (!id || jobBusy.value) return;
  jobBusy.value = true;
  const controller = new AbortController();
  pollController = controller;
  try {
    const finished = await pollLyricsJob(id, {
      signal: controller.signal,
      readJob: getLyricsJob,
      onUpdate: (update) => {
        jobStatus.value = update.status;
      },
    });
    if (finished.status === "succeeded") {
      jobId.value = null;
      await loadLyrics();
    } else {
      jobId.value = null;
      jobStatus.value = finished.status;
      jobError.value = finished.errorMessage || "The lyrics detection failed.";
    }
  } catch (caught) {
    handleJobError(caught);
  } finally {
    if (pollController === controller) {
      pollController = null;
      jobBusy.value = false;
    }
  }
}

async function ensureLyrics(): Promise<void> {
  const key = `${props.projectId}:${props.sourceFileId ?? ""}`;
  const document = await loadLyrics();
  if (hasValidLyrics(document)) return;
  if (jobId.value && (jobStatus.value === "queued" || jobStatus.value === "running")) {
    void resumeJob();
    return;
  }
  if (autoStartedFor === key) return;
  autoStartedFor = key;
  void startTranscription();
}

function resetForProject() {
  generation += 1;
  loadController?.abort();
  loadController = null;
  pollController?.abort();
  pollController = null;
  jobBusy.value = false;
  jobId.value = null;
  jobStatus.value = null;
  jobError.value = "";
  jobNotice.value = "";
  selectedChord.value = null;
  lyrics.value = null;
  loadState.value = "idle";
  loadError.value = "";
  autoStartedFor = "";
  lineElements.value = [];
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  event.preventDefault();
  emit("close");
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      document.addEventListener("keydown", onKeydown);
      void nextTick(() => panelRef.value?.focus());
      void ensureLyrics();
      return;
    }
    document.removeEventListener("keydown", onKeydown);
    loadController?.abort();
    loadController = null;
    pollController?.abort();
    pollController = null;
    jobBusy.value = false;
    dragState.value = null;
    document.body.style.userSelect = "";
  },
  { immediate: true }
);

watch(
  () => [props.projectId, props.sourceFileId],
  () => {
    resetForProject();
    if (props.open) void ensureLyrics();
  }
);

onBeforeUnmount(() => {
  generation += 1;
  loadController?.abort();
  pollController?.abort();
  document.removeEventListener("keydown", onKeydown);
  document.body.style.userSelect = "";
});
</script>

<template>
  <aside
    ref="panelRef"
    aria-label="Synchronized lyrics"
    class="relative flex h-full min-h-0 max-w-[85vw] shrink-0 flex-col overflow-hidden border-l border-line bg-panel/70 outline-none"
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
          <h2 class="text-sm font-semibold text-primary">Lyrics & chords</h2>
          <div class="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-muted">
            <span
              v-if="lyrics"
              class="rounded-full border px-2 py-0.5 font-semibold uppercase tracking-wider"
              :class="
                lyrics.source === 'ai'
                  ? 'border-accent/40 bg-accent/10 text-accent'
                  : 'border-line bg-panel-raised'
              "
            >
              {{ lyrics.source === "ai" ? "AI" : "Manual" }}
            </span>
            <span v-if="lyrics?.language">Language: {{ lyrics.language }}</span>
            <span v-if="jobLabel" role="status">{{ jobLabel }}</span>
            <span
              v-if="activeChordLabel"
              aria-live="polite"
              class="rounded border border-accent/30 bg-accent/10 px-1.5 py-0.5 font-semibold text-accent"
            >
              {{ activeChordLabel }}
            </span>
          </div>
        </div>
        <button
          aria-label="Close lyrics panel"
          class="flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel-raised hover:text-primary"
          type="button"
          @click="emit('close')"
        >
          <i aria-hidden="true" class="fa-solid fa-xmark text-base" />
        </button>
      </header>

      <div
        ref="scrollRef"
        class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
        @touchmove.passive="followPlayback = false"
        @wheel.passive="followPlayback = false"
      >
        <div
          v-if="loadState === 'loading' && !lyrics"
          class="space-y-2"
          data-testid="lyrics-skeleton"
        >
          <p class="sr-only" role="status">Loading lyrics…</p>
          <SkeletonBlock class="h-4 w-2/3" />
          <SkeletonBlock class="h-20 w-full rounded-lg" />
          <SkeletonBlock class="h-4 w-1/2" />
        </div>

        <div
          v-else-if="loadState === 'error'"
          class="rounded-lg border border-rose-300/20 bg-rose-300/5 p-3"
        >
          <p class="text-xs text-rose-200" role="alert">{{ loadError }}</p>
          <BaseButton class="mt-2" type="button" variant="secondary" @click="ensureLyrics">
            Retry
          </BaseButton>
        </div>

        <template v-else-if="lyrics">
          <div
            v-if="jobBusy || jobError || jobNotice"
            aria-live="polite"
            class="rounded-lg border border-line bg-panel-raised/60 px-3 py-2 text-xs"
          >
            <p v-if="jobBusy" class="text-muted">
              <i
                aria-hidden="true"
                class="fa-solid fa-spinner mr-1.5 animate-spin motion-reduce:animate-none"
              />
              {{ jobStatus === "queued" ? "Queued…" : "Isolating vocals and detecting lyrics…" }}
            </p>
            <p v-else-if="jobError" class="text-rose-200" role="alert">{{ jobError }}</p>
            <p v-else class="text-emerald-200">{{ jobNotice }}</p>
          </div>

          <div
            v-if="chordSourceLabel || chordSegments.length === 0"
            class="flex items-center justify-between gap-2 text-[10px] text-muted"
          >
            <span v-if="chordSourceLabel">Chords: {{ chordSourceLabel }}</span>
            <button
              v-else
              :disabled="jobBusy"
              class="rounded border border-line px-2 py-1 font-medium hover:text-primary disabled:opacity-40"
              type="button"
              @click="emit('request-chords')"
            >
              Analyze chords for this mix
            </button>
          </div>

          <ChordInspector v-if="displayedChord" :chord-label="displayedChord">
            <template #actions>
              <button
                v-if="selectedChord"
                class="text-[10px] text-muted hover:text-primary"
                type="button"
                @click="selectedChord = null"
              >
                Close
              </button>
              <span v-else class="text-[10px] text-muted">Following playback</span>
            </template>
          </ChordInspector>

          <p
            v-if="lyrics.segments.length === 0 && !jobBusy"
            class="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted"
            role="status"
          >
            No lyrics could be detected from this audio.
          </p>

          <ol v-else class="space-y-4" aria-label="Synchronized lyrics">
            <li
              v-for="(line, index) in lines"
              :key="line.id"
              :ref="(element) => setLineElement(element, index)"
              class="rounded-lg border-l-2 px-2 py-1.5 transition-colors"
              :class="
                index === activeLineIndex ? 'border-accent bg-accent/[0.06]' : 'border-transparent'
              "
            >
              <div class="flex flex-wrap gap-x-1.5 gap-y-1">
                <span
                  v-for="(word, wordIndex) in line.words"
                  :key="`${line.id}-${wordIndex}`"
                  class="inline-flex min-w-0 flex-col"
                >
                  <span
                    class="flex min-h-4 flex-wrap gap-1 text-[10px] font-semibold leading-4 text-accent"
                  >
                    <button
                      v-for="chord in word.chords"
                      :key="`${wordIndex}-${chord}`"
                      class="hover:underline"
                      type="button"
                      @click="selectedChord = chord"
                    >
                      {{ chord }}
                    </button>
                  </span>
                  <span class="text-sm leading-5 text-primary">{{ word.text }}</span>
                </span>
              </div>
            </li>
          </ol>

          <p v-if="chordSegments.length === 0" class="text-[11px] text-muted" role="status">
            No chord analysis is available for this track yet, so the lyrics are shown without
            chords.
          </p>
        </template>
      </div>

      <footer class="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
        <label class="flex items-center gap-1.5 text-[11px] text-muted">
          <input v-model="followPlayback" class="accent-accent" type="checkbox" />
          Follow playback
        </label>
        <BaseButton
          class="ml-auto"
          :disabled="jobBusy"
          type="button"
          variant="secondary"
          @click="startTranscription"
        >
          <i aria-hidden="true" class="fa-solid fa-rotate" />
          Re-transcribe
        </BaseButton>
      </footer>
    </template>

    <div v-else class="flex h-full flex-col items-center py-3">
      <button
        aria-label="Open lyrics panel"
        class="flex min-h-11 w-full flex-1 flex-col items-center gap-2 rounded-md text-muted hover:bg-panel-raised hover:text-primary"
        type="button"
        @click="emit('open')"
      >
        <i aria-hidden="true" class="fa-solid fa-music mt-1 text-base" />
        <span
          class="text-[10px] font-semibold uppercase tracking-[0.2em] [writing-mode:vertical-rl]"
        >
          Lyrics
        </span>
      </button>
    </div>
  </aside>
</template>
