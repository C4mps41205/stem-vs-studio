<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseButton from "../ui/BaseButton.vue";
import type { ChordSegment } from "../../services/chord-detection";

const props = withDefaults(
  defineProps<{
    chords: ChordSegment[];
    currentTime: number;
    busy?: boolean;
    error?: string;
    notice?: string;
    canAnalyze?: boolean;
  }>(),
  {
    busy: false,
    error: "",
    notice: "",
    canAnalyze: false,
  }
);

const emit = defineEmits<{ analyze: [] }>();

const chipElements = ref<Array<HTMLElement | undefined>>([]);

const activeIndex = computed(() => {
  const positionMs = Math.max(0, props.currentTime * 1000);
  for (let index = props.chords.length - 1; index >= 0; index -= 1) {
    const chord = props.chords[index];
    const isLast = index === props.chords.length - 1;
    if (
      positionMs >= chord.startMs &&
      (isLast ? positionMs <= chord.endMs : positionMs < chord.endMs)
    )
      return index;
  }
  return -1;
});

const activeChord = computed(() =>
  activeIndex.value >= 0 ? props.chords[activeIndex.value] : null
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

watch(
  () => props.chords,
  () => {
    chipElements.value = [];
  }
);

watch(activeIndex, async (index) => {
  if (index < 0) return;
  await nextTick();
  chipElements.value[index]?.scrollIntoView({
    block: "nearest",
    inline: "center",
    behavior: "smooth",
  });
});
</script>

<template>
  <section
    aria-labelledby="chord-strip-title"
    class="mx-3 mt-3 rounded-2xl border border-line bg-panel p-4"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p class="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Harmony</p>
        <h2
          id="chord-strip-title"
          class="mt-1 flex items-center gap-2 text-lg font-semibold tracking-tight"
        >
          <i aria-hidden="true" class="fa-solid fa-guitar text-accent" />
          Chords
        </h2>
      </div>
      <div class="flex items-center gap-2">
        <span
          v-if="activeChord"
          aria-live="polite"
          class="rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-sm font-semibold text-accent"
        >
          {{ activeChord.label }}
        </span>
        <BaseButton
          v-if="canAnalyze"
          :disabled="busy"
          type="button"
          variant="secondary"
          @click="emit('analyze')"
        >
          <i
            aria-hidden="true"
            :class="busy ? 'fa-solid fa-spinner animate-spin' : 'fa-solid fa-wand-magic-sparkles'"
          />
          {{ busy ? "Analyzing…" : chords.length ? "Re-analyze" : "Analyze chords" }}
        </BaseButton>
      </div>
    </div>

    <p v-if="busy && chords.length === 0" class="mt-4 text-sm text-muted" role="status">
      Detecting chords from the source audio…
    </p>
    <p v-else-if="error" class="mt-4 text-sm text-rose-200" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="mt-4 text-sm text-muted" role="status">{{ notice }}</p>
    <p v-else-if="chords.length === 0" class="mt-4 text-sm text-muted">
      No chord sequence yet. Analyze the song to show chords while it plays.
    </p>
    <ol v-else class="mt-4 flex gap-2 overflow-x-auto pb-2" aria-label="Chord sequence">
      <li
        v-for="(chord, index) in chords"
        :key="`${chord.startMs}-${index}`"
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
          <span class="text-sm font-semibold">{{ chord.label }}</span>
          <span class="text-[10px] tabular-nums">{{ formatTime(chord.startMs) }}</span>
        </div>
      </li>
    </ol>
  </section>
</template>
