<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseButton from "../ui/BaseButton.vue";
import SkeletonBlock from "../ui/SkeletonBlock.vue";
import GuitarChordDiagram from "./GuitarChordDiagram.vue";
import PianoChordDiagram from "./PianoChordDiagram.vue";
import { chordPrecisionWarning } from "../../services/chord-eligibility";
import { buildGuitarChordShape, chordTonePitchClasses } from "../../services/chord-shapes";
import type { TrackChordState } from "../../composables/useTrackChords";
import type { WorkspaceTrack } from "../../services/workspace";

const props = defineProps<{
  track: WorkspaceTrack;
  state: TrackChordState;
  currentTime: number;
}>();

const emit = defineEmits<{ close: []; reanalyze: [] }>();

const chipElements = ref<Array<HTMLElement | undefined>>([]);
const titleId = computed(() => `track-chords-title-${props.track.id}`);
const warning = computed(() => chordPrecisionWarning(props.track));

const activeIndex = computed(() => {
  const positionMs = Math.max(0, props.currentTime * 1000);
  const segments = props.state.segments;
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    const isLast = index === segments.length - 1;
    if (
      positionMs >= segment.startMs &&
      (isLast ? positionMs <= segment.endMs : positionMs < segment.endMs)
    ) {
      return index;
    }
  }
  return -1;
});

const activeChord = computed(() =>
  activeIndex.value >= 0 ? props.state.segments[activeIndex.value] : null
);
const guitarShape = computed(() =>
  activeChord.value ? buildGuitarChordShape(activeChord.value.label) : null
);
const pianoPitchClasses = computed(() =>
  activeChord.value ? chordTonePitchClasses(activeChord.value.label) : []
);
const showGuitar = computed(
  () =>
    props.track.stemKind === "guitar" ||
    props.track.kind === "source" ||
    props.track.kind === "recorded" ||
    props.track.stemKind === "other"
);
const showPiano = computed(
  () =>
    props.track.stemKind === "piano" ||
    props.track.kind === "source" ||
    props.track.kind === "recorded" ||
    props.track.stemKind === "other"
);

function formatTime(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function setChipElement(element: unknown, index: number): void {
  chipElements.value[index] = element instanceof HTMLElement ? element : undefined;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

watch(
  () => props.state.segments,
  () => {
    chipElements.value = [];
  }
);

watch(activeIndex, async (index) => {
  if (index < 0) return;
  await nextTick();
  chipElements.value[index]?.scrollIntoView?.({
    block: "nearest",
    inline: "center",
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
});
</script>

<template>
  <section
    :aria-labelledby="titleId"
    class="state-in bg-panel-raised/30 px-3 py-3 motion-reduce:animate-none sm:px-5"
  >
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h3
          :id="titleId"
          class="flex items-center gap-2 truncate text-sm font-semibold tracking-tight"
        >
          <i aria-hidden="true" class="fa-solid fa-guitar text-accent" />
          Chords · {{ track.name }}
        </h3>
        <p v-if="warning" class="mt-1 text-[11px] leading-5 text-amber-200">{{ warning }}</p>
      </div>
      <div class="flex items-center gap-2">
        <span
          v-if="activeChord"
          aria-atomic="true"
          aria-live="polite"
          class="rounded-md border border-accent/30 bg-accent/10 px-2 py-1 text-xs font-semibold text-accent"
        >
          {{ activeChord.label }}
        </span>
        <BaseButton
          :disabled="state.status === 'busy'"
          type="button"
          variant="secondary"
          @click="emit('reanalyze')"
        >
          <i
            aria-hidden="true"
            :class="
              state.status === 'busy'
                ? 'fa-solid fa-spinner animate-spin motion-reduce:animate-none'
                : 'fa-solid fa-rotate'
            "
          />
          {{ state.status === "busy" ? "Analyzing…" : "Re-analyze" }}
        </BaseButton>
        <BaseButton type="button" variant="ghost" @click="emit('close')">
          <i aria-hidden="true" class="fa-solid fa-xmark" />
          Close
        </BaseButton>
      </div>
    </div>

    <div v-if="activeChord" class="mt-3 flex flex-wrap gap-3">
      <GuitarChordDiagram v-if="showGuitar && guitarShape" :shape="guitarShape" />
      <PianoChordDiagram
        v-if="showPiano"
        :label="activeChord.label"
        :pitch-classes="pianoPitchClasses"
      />
    </div>

    <div
      v-if="state.status === 'busy' && state.segments.length === 0"
      aria-busy="true"
      class="mt-3"
    >
      <p class="sr-only" role="status">Detecting chords for {{ track.name }}</p>
      <div class="flex gap-2 overflow-hidden">
        <SkeletonBlock v-for="index in 5" :key="index" class="h-10 w-20 shrink-0 rounded-lg" />
      </div>
    </div>

    <p v-else-if="state.status === 'error'" class="mt-3 text-sm text-rose-200" role="alert">
      {{ state.error }}
    </p>
    <p v-else-if="state.notice" class="mt-3 text-sm text-muted" role="status">
      {{ state.notice }}
    </p>
    <p v-else-if="state.segments.length === 0" class="mt-3 text-sm text-muted" role="status">
      No chord sequence yet for this track.
    </p>
    <ol v-else class="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Chord sequence">
      <li
        v-for="(segment, index) in state.segments"
        :key="`${segment.startMs}-${index}`"
        :ref="(element) => setChipElement(element, index)"
        class="shrink-0"
      >
        <div
          :aria-current="index === activeIndex ? 'true' : undefined"
          class="flex min-w-16 flex-col items-center rounded-lg border px-2.5 py-1.5"
          :class="
            index === activeIndex
              ? 'border-accent/60 bg-accent/10 text-accent'
              : 'border-line bg-canvas/50 text-muted'
          "
        >
          <span class="text-sm font-semibold">{{ segment.label }}</span>
          <span class="text-[10px] tabular-nums">{{ formatTime(segment.startMs) }}</span>
        </div>
      </li>
    </ol>
  </section>
</template>
