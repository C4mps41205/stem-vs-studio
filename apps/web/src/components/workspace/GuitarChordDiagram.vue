<script setup lang="ts">
import { computed } from "vue";
import type { GuitarChordShape } from "../../services/chord-shapes";

const props = defineProps<{ shape: GuitarChordShape }>();

const FRET_ROWS = 5;
const LEFT = 22;
const TOP = 26;
const STRING_SPACING = 14;
const FRET_SPACING = 18;

const stringCount = computed(() => props.shape.frets.length);
const width = computed(() => LEFT * 2 + STRING_SPACING * (stringCount.value - 1));
const height = TOP + FRET_ROWS * FRET_SPACING + 10;

const notes = computed(() => props.shape.frets.map((fret, stringIndex) => ({ fret, stringIndex })));

function stringX(index: number): number {
  return LEFT + index * STRING_SPACING;
}

function rowForFret(fret: number): number {
  return props.shape.baseFret === 0 ? fret : fret - props.shape.baseFret + 1;
}

function fretY(fret: number): number {
  return TOP + (rowForFret(fret) - 0.5) * FRET_SPACING;
}

function isBarred(fret: number, stringIndex: number): boolean {
  const barre = props.shape.barre;
  return Boolean(
    barre && fret === barre.fret && stringIndex >= barre.fromString && stringIndex <= barre.toString
  );
}

function barreX(): number {
  const barre = props.shape.barre;
  return barre ? stringX(barre.fromString) - 4 : 0;
}

function barreWidth(): number {
  const barre = props.shape.barre;
  return barre ? (barre.toString - barre.fromString) * STRING_SPACING + 8 : 0;
}
</script>

<template>
  <figure class="rounded-xl border border-line bg-canvas/50 p-3">
    <figcaption class="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
      Guitar
    </figcaption>
    <svg
      :aria-label="`${shape.label} guitar chord`"
      class="text-primary"
      :height="height"
      role="img"
      :viewBox="`0 0 ${width} ${height}`"
      :width="width"
    >
      <title>{{ shape.label }} guitar chord</title>

      <line
        v-for="stringIndex in stringCount"
        :key="`string-${stringIndex}`"
        class="stroke-current text-muted/60"
        :x1="stringX(stringIndex - 1)"
        :x2="stringX(stringIndex - 1)"
        :y1="TOP"
        :y2="TOP + FRET_ROWS * FRET_SPACING"
      />
      <line
        v-for="fretLine in FRET_ROWS + 1"
        :key="`fret-${fretLine}`"
        class="stroke-current text-muted/60"
        :stroke-width="shape.baseFret === 0 && fretLine === 1 ? 3 : 1"
        :x1="LEFT"
        :x2="width - LEFT"
        :y1="TOP + (fretLine - 1) * FRET_SPACING"
        :y2="TOP + (fretLine - 1) * FRET_SPACING"
      />

      <text
        v-if="shape.baseFret > 0"
        class="fill-current text-[9px] text-muted"
        :x="LEFT - 8"
        :y="TOP + FRET_SPACING"
      >
        {{ shape.baseFret }}fr
      </text>

      <g v-for="note in notes" :key="note.stringIndex">
        <template v-if="note.fret === null">
          <text
            class="fill-current text-[10px] text-muted"
            text-anchor="middle"
            :x="stringX(note.stringIndex)"
            :y="TOP - 6"
          >
            ×
          </text>
        </template>
        <template v-else-if="note.fret === 0">
          <circle
            class="fill-none stroke-current text-muted"
            r="3.5"
            :cx="stringX(note.stringIndex)"
            :cy="TOP - 8"
          />
        </template>
        <template v-else-if="!isBarred(note.fret, note.stringIndex)">
          <circle
            class="fill-current text-accent"
            :cx="stringX(note.stringIndex)"
            :cy="fretY(note.fret)"
            r="5"
          />
        </template>
      </g>

      <rect
        v-if="shape.barre"
        class="fill-current text-accent"
        height="8"
        rx="4"
        :width="barreWidth()"
        :x="barreX()"
        :y="fretY(shape.barre.fret) - 4"
      />
    </svg>
  </figure>
</template>
