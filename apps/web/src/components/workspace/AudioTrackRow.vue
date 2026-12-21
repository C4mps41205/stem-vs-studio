<script setup lang="ts">
import { computed, nextTick, ref, type ComponentPublicInstance } from "vue";
import WaveformDisplay from "./WaveformDisplay.vue";
import { isChordEligibleTrack } from "../../services/chord-eligibility";
import type { WorkspaceTrack } from "../../services/workspace";

const props = withDefaults(
  defineProps<{
    track: WorkspaceTrack;
    selected: boolean;
    muted: boolean;
    solo: boolean;
    volume: number;
    pan?: number;
    gridMarks?: { fraction: number; major: boolean }[];
    downloadBusy: boolean;
  }>(),
  {
    pan: 0,
    gridMarks: () => [],
  }
);

const emit = defineEmits<{
  select: [];
  "audio-element": [element: HTMLAudioElement | null];
  "time-update": [currentTime: number];
  metadata: [duration: number];
  "media-ready": [];
  ended: [];
  "media-error": [];
  mute: [];
  solo: [];
  volume: [value: number];
  pan: [value: number];
  seek: [fraction: number];
  "select-start": [fraction: number];
  "select-move": [fraction: number];
  "select-commit": [start: number, end: number];
  retry: [];
  download: [];
  "view-chords": [];
  rename: [name: string];
  delete: [];
}>();

const chordEligible = computed(() => isChordEligibleTrack(props.track));
const chordReady = computed(() => props.track.mediaState === "ready");
const renaming = ref(false);
const draftName = ref("");
const renameInput = ref<HTMLInputElement | null>(null);

async function startRename() {
  draftName.value = props.track.name;
  renaming.value = true;
  await nextTick();
  renameInput.value?.focus();
  renameInput.value?.select();
}

function commitRename() {
  if (!renaming.value) return;
  renaming.value = false;
  const name = draftName.value.trim();
  if (name && name !== props.track.name) emit("rename", name);
}

function cancelRename() {
  renaming.value = false;
  draftName.value = "";
}

function setAudioElement(value: Element | ComponentPublicInstance | null) {
  emit("audio-element", value instanceof HTMLAudioElement ? value : null);
}

function onTimeUpdate(event: Event) {
  const audio = event.currentTarget;
  if (audio instanceof HTMLAudioElement) emit("time-update", audio.currentTime);
}

function onMetadata(event: Event) {
  const audio = event.currentTarget;
  if (audio instanceof HTMLAudioElement) emit("metadata", audio.duration);
}

function onVolumeChange(event: Event) {
  const input = event.currentTarget;
  if (input instanceof HTMLInputElement) emit("volume", Number(input.value) / 100);
}

function onPanChange(event: Event) {
  const input = event.currentTarget;
  if (input instanceof HTMLInputElement) emit("pan", Number(input.value) / 100);
}

function showStatusLine(): boolean {
  if (props.track.downloadError) return true;
  if (props.track.kind === "metronome") return false;
  return props.track.mediaState !== "ready";
}
</script>

<template>
  <article
    class="grid grid-cols-[15rem_minmax(0,1fr)] border-t border-line"
    :class="selected ? 'bg-accent/[0.04] shadow-[inset_2px_0_0_0_var(--color-accent)]' : 'bg-panel'"
  >
    <div
      class="sticky left-0 z-10 flex min-w-0 flex-col gap-2 border-r border-line p-2.5"
      :class="selected ? 'bg-panel-raised' : 'bg-panel'"
    >
      <div class="flex min-w-0 items-center justify-between gap-2">
        <input
          v-if="renaming"
          ref="renameInput"
          v-model="draftName"
          :aria-label="`Rename ${track.name}`"
          class="min-w-0 flex-1 rounded-md border border-line bg-panel px-1.5 py-0.5 text-sm text-primary"
          type="text"
          @blur="commitRename"
          @keydown.enter.prevent="commitRename"
          @keydown.esc.prevent="cancelRename"
        />
        <button
          v-else
          class="min-w-0 truncate text-left text-sm font-semibold text-primary hover:text-accent"
          :aria-pressed="selected"
          type="button"
          @click="emit('select')"
        >
          {{ track.name }}
        </button>
        <button
          v-if="chordEligible"
          :aria-label="`Chords for ${track.name}`"
          :disabled="!chordReady"
          :title="chordReady ? 'View chords' : 'Audio must finish loading first.'"
          class="flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-panel hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          type="button"
          @click="emit('view-chords')"
        >
          <i aria-hidden="true" class="fa-solid fa-guitar text-base" />
        </button>
        <details class="relative shrink-0">
          <summary
            :aria-label="`Track actions for ${track.name}`"
            class="flex size-7 cursor-pointer list-none items-center justify-center rounded-md text-muted hover:bg-panel hover:text-primary [&::-webkit-details-marker]:hidden"
          >
            <i aria-hidden="true" class="fa-solid fa-ellipsis-vertical text-base" />
          </summary>
          <div
            class="absolute right-0 top-full z-20 mt-1 w-44 rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30"
          >
            <button
              v-if="track.kind !== 'metronome'"
              :aria-label="`Download ${track.name} stem`"
              :disabled="downloadBusy"
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary disabled:cursor-wait disabled:opacity-50"
              type="button"
              @click="emit('download')"
            >
              {{ downloadBusy ? "Preparing..." : "Download stem" }}
            </button>
            <button
              v-if="
                track.fileId && (track.mediaState === 'unavailable' || track.mediaState === 'error')
              "
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="emit('retry')"
            >
              Reload audio
            </button>
            <button
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="emit('select')"
            >
              Focus track
            </button>
            <button
              v-if="chordEligible"
              :aria-label="`View chords for ${track.name}`"
              :disabled="!chordReady"
              :title="chordReady ? undefined : 'Audio must finish loading first.'"
              class="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              @click="emit('view-chords')"
            >
              <i aria-hidden="true" class="fa-solid fa-guitar" />
              View chords
            </button>
            <button
              v-if="track.kind === 'recorded'"
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="startRename"
            >
              Rename take
            </button>
            <button
              v-if="track.kind === 'recorded'"
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-rose-200 hover:bg-panel-raised"
              type="button"
              @click="emit('delete')"
            >
              Delete take
            </button>
          </div>
        </details>
      </div>

      <label class="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted">
        <span class="w-7 shrink-0">Vol</span>
        <input
          class="min-w-0 flex-1 accent-accent"
          :aria-label="`Volume for ${track.name}`"
          max="100"
          min="0"
          :value="Math.round(volume * 100)"
          type="range"
          @input="onVolumeChange"
        />
        <span class="w-7 shrink-0 text-right tabular-nums">{{ Math.round(volume * 100) }}</span>
      </label>

      <div class="flex items-center gap-1.5">
        <button
          class="flex size-7 items-center justify-center rounded-md border text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-accent"
          :class="
            muted
              ? 'border-rose-300/50 bg-rose-300/10 text-rose-200'
              : 'border-line text-muted hover:text-primary'
          "
          :aria-label="`${muted ? 'Unmute' : 'Mute'} ${track.name}`"
          :aria-pressed="muted"
          type="button"
          @click="emit('mute')"
        >
          M
        </button>
        <button
          class="flex size-7 items-center justify-center rounded-md border text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-accent"
          :class="
            solo
              ? 'border-accent bg-accent/10 text-accent'
              : 'border-line text-muted hover:text-primary'
          "
          :aria-label="`${solo ? 'Unsolo' : 'Solo'} ${track.name}`"
          :aria-pressed="solo"
          type="button"
          @click="emit('solo')"
        >
          S
        </button>
        <label class="ml-auto flex min-w-0 items-center gap-1 text-[10px] text-muted">
          <span>L</span>
          <input
            class="w-16 min-w-0 accent-accent"
            :aria-label="`Pan for ${track.name}`"
            max="100"
            min="-100"
            :value="Math.round(pan * 100)"
            type="range"
            @input="onPanChange"
          />
          <span>R</span>
        </label>
      </div>
    </div>

    <div class="flex min-w-0 flex-col">
      <div class="relative min-w-0 flex-1">
        <WaveformDisplay
          :interactive="true"
          :label="track.name"
          :peaks="track.waveform?.peaks ?? null"
          :unavailable-message="
            track.waveformState === 'loading'
              ? 'Loading waveform…'
              : track.waveformError || 'Waveform unavailable; playback can still work.'
          "
          @seek="emit('seek', $event)"
          @select-commit="(start, end) => emit('select-commit', start, end)"
          @select-move="emit('select-move', $event)"
          @select-start="emit('select-start', $event)"
        />
        <div
          v-if="gridMarks.length"
          aria-hidden="true"
          class="pointer-events-none absolute inset-0"
        >
          <span
            v-for="(mark, index) in gridMarks"
            :key="index"
            class="absolute inset-y-0 border-l"
            :class="mark.major ? 'border-line' : 'border-line/40'"
            :style="{ left: `${mark.fraction * 100}%` }"
          />
        </div>
      </div>
      <div
        v-if="showStatusLine()"
        class="flex min-h-4 items-center justify-between gap-3 px-2 text-[11px] text-muted"
      >
        <p v-if="track.mediaState === 'error'" class="truncate text-rose-200" role="alert">
          {{ track.mediaError || "Audio could not be loaded." }}
        </p>
        <p v-else-if="track.mediaState === 'loading'" class="truncate">Loading audio…</p>
        <p v-else-if="track.mediaState === 'unavailable'" class="truncate">Audio unavailable</p>
        <p v-if="track.downloadError" class="truncate text-rose-200" role="alert">
          {{ track.downloadError }}
        </p>
      </div>
    </div>

    <div v-if="$slots.chords" class="col-span-2 border-t border-line/70">
      <slot name="chords" />
    </div>

    <audio
      v-if="track.mediaUrl || track.fileId"
      :ref="setAudioElement"
      aria-hidden="true"
      class="sr-only"
      preload="auto"
      :src="track.mediaUrl ?? undefined"
      tabindex="-1"
      @ended="emit('ended')"
      @error="emit('media-error')"
      @canplaythrough="emit('media-ready')"
      @loadedmetadata="onMetadata"
      @timeupdate="onTimeUpdate"
    />
  </article>
</template>
