<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  peaks: number[] | null;
  progress: number;
  label: string;
  unavailableMessage: string;
}>();

const path = computed(() => {
  const peaks = props.peaks;
  if (!peaks?.length) return "";
  const coordinates = peaks.map((peak, index) => {
    const x = peaks.length === 1 ? 500 : (index / (peaks.length - 1)) * 1000;
    const amplitude = Math.max(0, Math.min(1, peak)) * 44;
    return { top: `${x} ${50 - amplitude}`, bottom: `${x} ${50 + amplitude}` };
  });
  const top = coordinates.map((point) => point.top).join(" L ");
  const bottom = [...coordinates].reverse().map((point) => point.bottom).join(" L ");
  return `M 0 50 L ${top} L 1000 50 L ${bottom} Z`;
});

const progress = computed(() => Math.max(0, Math.min(1, props.progress)));
</script>

<template>
  <div class="relative h-16 overflow-hidden rounded-lg border border-line bg-canvas">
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
        class="absolute inset-0 size-full p-1 text-slate-500"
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
        <svg class="absolute inset-0 size-full p-1" preserveAspectRatio="none" viewBox="0 0 1000 100">
          <path :d="path" fill="currentColor" fill-opacity=".95" />
        </svg>
      </div>
      <span class="sr-only">{{ label }} waveform</span>
    </template>
  </div>
</template>
