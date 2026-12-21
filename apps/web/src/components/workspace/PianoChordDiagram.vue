<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ label: string; pitchClasses: number[] }>();

const WHITE_KEYS = [
  { pitchClass: 0, name: "C" },
  { pitchClass: 2, name: "D" },
  { pitchClass: 4, name: "E" },
  { pitchClass: 5, name: "F" },
  { pitchClass: 7, name: "G" },
  { pitchClass: 9, name: "A" },
  { pitchClass: 11, name: "B" },
] as const;

const BLACK_KEYS = [
  { pitchClass: 1, name: "C#", afterWhite: 0 },
  { pitchClass: 3, name: "D#", afterWhite: 1 },
  { pitchClass: 6, name: "F#", afterWhite: 3 },
  { pitchClass: 8, name: "G#", afterWhite: 4 },
  { pitchClass: 10, name: "A#", afterWhite: 5 },
] as const;

const WHITE_WIDTH = 24;
const WHITE_HEIGHT = 76;
const BLACK_WIDTH = 14;
const BLACK_HEIGHT = 48;
const width = WHITE_WIDTH * WHITE_KEYS.length;
const height = WHITE_HEIGHT + 16;

const active = computed(() => new Set(props.pitchClasses));

function whiteX(index: number): number {
  return index * WHITE_WIDTH;
}

function blackX(afterWhite: number): number {
  return (afterWhite + 1) * WHITE_WIDTH - BLACK_WIDTH / 2;
}
</script>

<template>
  <figure class="rounded-xl border border-line bg-canvas/50 p-3">
    <figcaption class="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
      Piano
    </figcaption>
    <svg
      :aria-label="`${label} piano chord`"
      :height="height"
      role="img"
      :viewBox="`0 0 ${width} ${height}`"
      :width="width"
    >
      <title>{{ label }} piano chord</title>

      <g v-for="(key, index) in WHITE_KEYS" :key="key.name">
        <rect
          :class="active.has(key.pitchClass) ? 'fill-accent text-canvas' : 'fill-panel-raised'"
          :data-testid="`piano-key-${key.pitchClass}`"
          :height="WHITE_HEIGHT"
          stroke="currentColor"
          :width="WHITE_WIDTH - 1"
          :x="whiteX(index)"
          y="0"
        />
        <text
          class="fill-current text-[8px] text-muted"
          text-anchor="middle"
          :x="whiteX(index) + WHITE_WIDTH / 2"
          :y="WHITE_HEIGHT + 10"
        >
          {{ key.name }}
        </text>
      </g>

      <g v-for="key in BLACK_KEYS" :key="key.name">
        <rect
          :class="active.has(key.pitchClass) ? 'fill-accent text-canvas' : 'fill-panel'"
          :data-testid="`piano-key-${key.pitchClass}`"
          :height="BLACK_HEIGHT"
          stroke="currentColor"
          :width="BLACK_WIDTH"
          :x="blackX(key.afterWhite)"
          y="0"
        />
      </g>
    </svg>
  </figure>
</template>
