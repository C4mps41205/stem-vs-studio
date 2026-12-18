<script setup lang="ts">
import { computed, ref } from "vue";

const props = withDefaults(
  defineProps<{
    peaks: number[] | null;
    progress: number;
    label: string;
    unavailableMessage: string;
    interactive?: boolean;
  }>(),
  {
    interactive: false
  }
);

const emit = defineEmits<{
  seek: [fraction: number];
  "select-start": [fraction: number];
  "select-move": [fraction: number];
  "select-commit": [start: number, end: number];
}>();

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

const path = computed(() => {
  const peaks = props.peaks;
  if (!peaks?.length) return "";
  const coordinates = peaks.map((peak, index) => {
    const x = peaks.length === 1 ? 500 : (index / (peaks.length - 1)) * 1000;
    const amplitude = Math.max(0, Math.min(1, peak)) * 48;
    return { top: `${x} ${50 - amplitude}`, bottom: `${x} ${50 + amplitude}` };
  });
  const top = coordinates.map((point) => point.top).join(" L ");
  const bottom = [...coordinates].reverse().map((point) => point.bottom).join(" L ");
  return `M 0 50 L ${top} L 1000 50 L ${bottom} Z`;
});

const progress = computed(() => clamp01(props.progress));

const container = ref<HTMLElement | null>(null);
const dragStart = ref<number | null>(null);

function fractionFromEvent(event: PointerEvent): number {
  const element = container.value;
  if (!element) return 0;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return clamp01((event.clientX - rect.left) / rect.width);
}

function onPointerDown(event: PointerEvent) {
  if (!props.interactive) return;
  dragStart.value = fractionFromEvent(event);
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  emit("select-start", dragStart.value);
}

function onPointerMove(event: PointerEvent) {
  if (dragStart.value == null) return;
  emit("select-move", fractionFromEvent(event));
}

function onPointerUp(event: PointerEvent) {
  if (dragStart.value == null) return;
  const start = dragStart.value;
  const end = fractionFromEvent(event);
  dragStart.value = null;
  if (Math.abs(end - start) > 0.01) {
    emit("select-commit", Math.min(start, end), Math.max(start, end));
  } else {
    emit("seek", start);
  }
}

function onKeydown(event: KeyboardEvent) {
  if (!props.interactive) return;
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
  event.preventDefault();
  const step = 0.02;
  emit("seek", clamp01(progress.value + (event.key === "ArrowRight" ? step : -step)));
}
</script>

<template>
  <div
    ref="container"
    :aria-label="interactive ? `${label} waveform. Click to seek, drag to select a loop region.` : undefined"
    :aria-valuemax="interactive ? 1 : undefined"
    :aria-valuemin="interactive ? 0 : undefined"
    :aria-valuenow="interactive ? Number(progress.toFixed(3)) : undefined"
    class="relative h-full min-h-16 w-full select-none overflow-hidden bg-canvas"
    :class="interactive ? 'cursor-crosshair touch-none' : ''"
    :role="interactive ? 'slider' : undefined"
    :tabindex="interactive ? 0 : undefined"
    @keydown="onKeydown"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
  >
    <p
      v-if="!peaks?.length"
      role="status"
      class="flex h-full items-center justify-center px-3 text-center text-xs leading-5 text-muted"
    >
      {{ unavailableMessage }}
    </p>
    <template v-else>
      <svg
        aria-hidden="true"
        class="absolute inset-0 size-full text-slate-500"
        preserveAspectRatio="none"
        viewBox="0 0 1000 100"
      >
        <path :d="path" fill="currentColor" fill-opacity=".72" />
      </svg>
      <div
        aria-hidden="true"
        class="absolute inset-0 text-accent"
        :style="{ clipPath: `inset(0 ${(1 - progress) * 100}% 0 0)` }"
      >
        <svg class="absolute inset-0 size-full" preserveAspectRatio="none" viewBox="0 0 1000 100">
          <path :d="path" fill="currentColor" fill-opacity=".95" />
        </svg>
      </div>
      <div
        aria-hidden="true"
        class="absolute inset-y-0 w-px bg-accent-strong"
        :style="{ left: `${progress * 100}%` }"
      />
      <span class="sr-only">{{ label }} waveform</span>
    </template>
  </div>
</template>
