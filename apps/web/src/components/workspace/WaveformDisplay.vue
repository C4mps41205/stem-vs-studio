<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = withDefaults(
  defineProps<{
    peaks: number[] | null;
    progress?: number;
    label: string;
    unavailableMessage: string;
    interactive?: boolean;
  }>(),
  {
    progress: 0,
    interactive: false,
  }
);

const emit = defineEmits<{
  seek: [fraction: number];
  "select-start": [fraction: number];
  "select-move": [fraction: number];
  "select-commit": [start: number, end: number];
}>();

const WAVE_COLOR = "#64748b";
const PLAYED_COLOR = "#5fe0cf";

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

const progress = computed(() => clamp01(props.progress));
const container = ref<HTMLElement | null>(null);
const baseCanvas = ref<HTMLCanvasElement | null>(null);
const playedCanvas = ref<HTMLCanvasElement | null>(null);
const size = ref({ width: 0, height: 0 });
const dragStart = ref<number | null>(null);
let resizeObserver: ResizeObserver | null = null;

function drawWaveform() {
  const peaks = props.peaks;
  const base = baseCanvas.value;
  const played = playedCanvas.value;
  const { width, height } = size.value;
  if (!peaks?.length || !base || !played || width <= 0 || height <= 0) return;

  const dpr =
    typeof window !== "undefined" && window.devicePixelRatio ? window.devicePixelRatio : 1;
  const draw = (canvas: HTMLCanvasElement, color: string) => {
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = color;
    const middle = height / 2;
    const step = width / peaks.length;
    const barWidth = Math.max(1, step * 0.7);
    peaks.forEach((peak, index) => {
      const amplitude = Math.max(0, Math.min(1, peak)) * (height / 2) * 0.96;
      context.fillRect(index * step, middle - amplitude, barWidth, amplitude * 2);
    });
  };

  draw(base, WAVE_COLOR);
  draw(played, PLAYED_COLOR);
}

function measure() {
  const element = container.value;
  if (!element) return;
  const rect = element.getBoundingClientRect();
  size.value = {
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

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

onMounted(() => {
  measure();
  drawWaveform();
  if (typeof ResizeObserver !== "undefined" && container.value) {
    resizeObserver = new ResizeObserver(() => {
      measure();
      drawWaveform();
    });
    resizeObserver.observe(container.value);
  }
});

watch(
  () => [props.peaks, size.value.width, size.value.height],
  () => drawWaveform()
);

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <div
    ref="container"
    :aria-label="
      interactive ? `${label} waveform. Click to seek, drag to select a loop region.` : undefined
    "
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
      <canvas ref="baseCanvas" aria-hidden="true" class="absolute inset-0 size-full" />
      <div
        aria-hidden="true"
        class="absolute inset-y-0 left-0 overflow-hidden"
        :style="{ width: `calc(var(--svs-progress, ${progress}) * 100%)` }"
      >
        <canvas
          ref="playedCanvas"
          class="absolute inset-y-0 left-0 h-full"
          :style="{ width: `${size.width}px` }"
        />
      </div>
      <span class="sr-only">{{ label }} waveform</span>
    </template>
  </div>
</template>
