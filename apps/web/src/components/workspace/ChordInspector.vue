<script setup lang="ts">
import { computed, ref, watch } from "vue";
import GuitarChordDiagram from "./GuitarChordDiagram.vue";
import PianoChordDiagram from "./PianoChordDiagram.vue";
import { parseChordLabel } from "../../services/chord-shapes";
import {
  buildGuitarShapeOptions,
  buildPianoVoicings,
  chordRole,
  GUITAR_TUNINGS,
} from "../../services/chord-voicings";

const props = defineProps<{ chordLabel: string }>();

const tab = ref<"guitar" | "piano">("guitar");
const tuningId = ref(GUITAR_TUNINGS[0].id);
const guitarIndex = ref(0);
const pianoIndex = ref(0);

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

const parsed = computed(() => parseChordLabel(props.chordLabel));
const tuning = computed(
  () => GUITAR_TUNINGS.find((preset) => preset.id === tuningId.value) ?? GUITAR_TUNINGS[0]
);
const guitarOptions = computed(() =>
  buildGuitarShapeOptions(props.chordLabel, {
    stringCount: tuning.value.stringCount,
    tuning: tuning.value.tuning,
  })
);
const selectedGuitar = computed(() => guitarOptions.value[guitarIndex.value] ?? null);
const pianoVoicings = computed(() => buildPianoVoicings(props.chordLabel));
const selectedPiano = computed(() => pianoVoicings.value[pianoIndex.value] ?? null);

watch(
  () => props.chordLabel,
  () => {
    guitarIndex.value = 0;
    pianoIndex.value = 0;
  }
);

watch(guitarOptions, () => {
  guitarIndex.value = 0;
});

function noteName(pitchClass: number): string {
  return NOTE_NAMES[((pitchClass % 12) + 12) % 12];
}

function roleClass(pitchClass: number): string {
  if (!parsed.value) return "text-muted";
  return {
    root: "text-accent",
    third: "text-sky-200",
    fifth: "text-emerald-200",
    seventh: "text-amber-200",
    extension: "text-rose-200",
  }[chordRole(parsed.value, pitchClass)];
}
</script>

<template>
  <section aria-label="Chord shapes" class="rounded-xl border border-line bg-panel p-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-sm font-semibold tracking-tight">{{ chordLabel }}</h3>
      <div class="flex items-center gap-2">
        <slot name="actions" />
        <div
          class="flex rounded-lg border border-line p-0.5"
          role="tablist"
          aria-label="Instrument"
        >
          <button
            v-for="option in ['guitar', 'piano'] as const"
            :key="option"
            :aria-selected="tab === option"
            class="rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize"
            :class="tab === option ? 'bg-accent/15 text-accent' : 'text-muted hover:text-primary'"
            role="tab"
            type="button"
            @click="tab = option"
          >
            {{ option }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="tab === 'guitar'" class="mt-3 space-y-3">
      <label class="flex items-center gap-2 text-[11px] text-muted">
        Tuning
        <select
          v-model="tuningId"
          class="min-h-8 flex-1 rounded-md border border-line bg-canvas px-2 text-xs text-primary"
        >
          <option v-for="preset in GUITAR_TUNINGS" :key="preset.id" :value="preset.id">
            {{ preset.label }}
          </option>
        </select>
      </label>

      <div v-if="guitarOptions.length" class="flex flex-wrap gap-1.5">
        <button
          v-for="(option, index) in guitarOptions"
          :key="`${option.name}-${index}`"
          class="rounded-md border px-2 py-1 text-[10px] font-medium"
          :class="
            index === guitarIndex
              ? 'border-accent/60 bg-accent/10 text-accent'
              : 'border-line text-muted hover:text-primary'
          "
          type="button"
          @click="guitarIndex = index"
        >
          {{ option.name }}
        </button>
      </div>

      <GuitarChordDiagram v-if="selectedGuitar" :shape="selectedGuitar" />
      <p v-else class="text-xs text-muted">No playable shape was found for this tuning.</p>
    </div>

    <div v-else class="mt-3 space-y-3">
      <div v-if="pianoVoicings.length" class="flex flex-wrap gap-1.5">
        <button
          v-for="(voicing, index) in pianoVoicings"
          :key="voicing.name"
          class="rounded-md border px-2 py-1 text-[10px] font-medium"
          :class="
            index === pianoIndex
              ? 'border-accent/60 bg-accent/10 text-accent'
              : 'border-line text-muted hover:text-primary'
          "
          type="button"
          @click="pianoIndex = index"
        >
          {{ voicing.name }}
        </button>
      </div>

      <template v-if="selectedPiano">
        <PianoChordDiagram
          :label="selectedPiano.name"
          :pitch-classes="[...new Set(selectedPiano.notes.map((note) => note.pitchClass))]"
        />
        <ul class="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
          <li
            v-for="(note, index) in selectedPiano.notes"
            :key="`${note.pitchClass}-${note.octave}-${index}`"
            :class="roleClass(note.pitchClass)"
          >
            <span class="font-semibold">{{ note.hand === "left" ? "L" : "R" }}</span>
            {{ noteName(note.pitchClass) }}{{ note.octave }}
          </li>
        </ul>
      </template>
    </div>
  </section>
</template>
