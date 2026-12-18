<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(
  defineProps<{
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    error: string;
    canPlay: boolean;
    trackLabel?: string;
    loop?: boolean;
    bpm?: number;
    timeSignature?: string;
    keyLabel?: string;
    masterVolume?: number;
    gridUnit?: "beats" | "seconds";
  }>(),
  {
    trackLabel: "No track selected",
    loop: false,
    bpm: 120,
    timeSignature: "4/4",
    keyLabel: "C",
    masterVolume: 1,
    gridUnit: "beats"
  }
);

const emit = defineEmits<{
  play: [];
  pause: [];
  seek: [value: number];
  rewind: [];
  forward: [];
  "toggle-loop": [];
  "master-volume": [value: number];
  pitch: [delta: number];
  download: [];
}>();

const beatsPerBar = computed(() => {
  const numerator = Number(props.timeSignature.split("/")[0]);
  return Number.isFinite(numerator) && numerator > 0 ? numerator : 4;
});

const barPosition = computed(() => {
  const secondsPerBeat = 60 / Math.max(1, props.bpm);
  const totalBeats = Math.max(0, props.currentTime) / secondsPerBeat;
  const bar = Math.floor(totalBeats / beatsPerBar.value) + 1;
  const beat = Math.floor(totalBeats % beatsPerBar.value) + 1;
  return { bar, beat };
});

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const wholeSeconds = Math.floor(seconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = wholeSeconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function onSeek(event: Event) {
  const input = event.currentTarget;
  if (input instanceof HTMLInputElement) emit("seek", Number(input.value));
}

function onMasterVolume(event: Event) {
  const input = event.currentTarget;
  if (input instanceof HTMLInputElement) emit("master-volume", Number(input.value) / 100);
}

function togglePlayback() {
  if (props.isPlaying) emit("pause");
  else emit("play");
}
</script>

<template>
  <footer class="sticky bottom-0 z-20 border-t border-line bg-panel/95 shadow-[0_-12px_30px_rgba(0,0,0,0.28)] backdrop-blur">
    <input
      class="block h-1.5 w-full cursor-pointer accent-accent disabled:cursor-not-allowed"
      aria-label="Seek through the song"
      :disabled="duration <= 0"
      :max="duration"
      min="0"
      :value="currentTime"
      type="range"
      @input="onSeek"
    />
    <div class="flex flex-wrap items-center gap-3 px-4 py-2 sm:px-6">
      <div class="flex min-w-0 items-center gap-2 sm:w-56">
        <details class="relative shrink-0">
          <summary
            aria-label="Current track menu"
            class="flex size-8 cursor-pointer list-none items-center justify-center rounded-md border border-line text-muted hover:text-primary [&::-webkit-details-marker]:hidden"
          >
            <svg aria-hidden="true" class="size-4" fill="none" viewBox="0 0 24 24">
              <path d="M4 7h16M4 12h10M4 17h13" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" />
            </svg>
          </summary>
          <div class="absolute bottom-full left-0 z-30 mb-2 w-48 rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30">
            <button
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="emit('download')"
            >
              Download current track
            </button>
          </div>
        </details>
        <p class="min-w-0 truncate text-xs">
          <span class="block truncate font-semibold text-primary">{{ trackLabel }}</span>
          <span class="block text-[10px] uppercase tracking-wider text-muted">Now focused</span>
        </p>
      </div>

      <div class="flex flex-1 flex-col items-center gap-1">
        <div class="flex items-center gap-2">
          <input
            class="hidden w-24 accent-accent md:block"
            aria-label="Master volume"
            max="100"
            min="0"
            :value="Math.round(masterVolume * 100)"
            type="range"
            @input="onMasterVolume"
          />
          <button
            aria-label="Rewind 5 seconds"
            class="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel-raised hover:text-primary"
            type="button"
            @click="emit('rewind')"
          >
            <svg aria-hidden="true" class="size-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M11 12 20 6v12l-9-6Zm-7 0 9-6v12l-9-6Z" />
            </svg>
          </button>
          <button
            class="flex size-11 items-center justify-center rounded-full bg-accent text-canvas transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
            :aria-label="isPlaying ? 'Pause playback' : 'Play playback'"
            :disabled="!canPlay && !isPlaying"
            type="button"
            @click="togglePlayback"
          >
            <svg v-if="isPlaying" aria-hidden="true" class="size-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M7 5h4v14H7zM15 5h4v14h-4z" />
            </svg>
            <svg v-else aria-hidden="true" class="ml-0.5 size-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M7 4.8v14.4L19 12 7 4.8Z" />
            </svg>
          </button>
          <button
            aria-label="Forward 5 seconds"
            class="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel-raised hover:text-primary"
            type="button"
            @click="emit('forward')"
          >
            <svg aria-hidden="true" class="size-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="m13 12-9 6V6l9 6Zm7 0-9 6V6l9 6Z" />
            </svg>
          </button>
          <button
            class="flex size-9 items-center justify-center rounded-full border transition-colors"
            :class="loop ? 'border-accent bg-accent/10 text-accent' : 'border-transparent text-muted hover:bg-panel-raised hover:text-primary'"
            aria-label="Toggle loop"
            :aria-pressed="loop"
            type="button"
            @click="emit('toggle-loop')"
          >
            <svg aria-hidden="true" class="size-4" fill="none" viewBox="0 0 24 24">
              <path d="M17 3l3 3-3 3M7 21l-3-3 3-3" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" />
              <path d="M20 6H8a4 4 0 0 0-4 4M4 18h12a4 4 0 0 0 4-4" stroke="currentColor" stroke-linecap="round" stroke-width="1.6" />
            </svg>
          </button>
        </div>
        <p class="text-[11px] tabular-nums text-muted">
          <span>{{ formatTime(currentTime) }} / {{ formatTime(duration) }}</span>
          <span class="mx-1.5">·</span>
          <span v-if="gridUnit === 'beats'">Bar {{ barPosition.bar }}.{{ barPosition.beat }}</span>
          <span v-else>{{ currentTime.toFixed(2) }} s</span>
        </p>
      </div>

      <div class="flex items-center gap-2 sm:justify-end">
        <div class="hidden items-center gap-1 text-[11px] text-muted lg:flex">
          <span class="uppercase tracking-wider">Key</span>
          <button
            aria-label="Lower pitch"
            class="flex size-6 items-center justify-center rounded border border-line hover:text-primary"
            type="button"
            @click="emit('pitch', -1)"
          >
            −
          </button>
          <span class="w-7 text-center font-semibold text-primary">{{ keyLabel }}</span>
          <button
            aria-label="Raise pitch"
            class="flex size-6 items-center justify-center rounded border border-line hover:text-primary"
            type="button"
            @click="emit('pitch', 1)"
          >
            +
          </button>
        </div>
        <div class="hidden items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-muted md:flex">
          <span class="tabular-nums text-primary">{{ bpm }}</span>
          <span>BPM</span>
          <span>·</span>
          <span>{{ timeSignature }}</span>
        </div>
        <details class="relative">
          <summary
            class="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-semibold text-muted hover:border-accent/50 hover:text-primary [&::-webkit-details-marker]:hidden"
          >
            Export
            <svg aria-hidden="true" class="size-3.5" fill="none" viewBox="0 0 24 24">
              <path d="m6 9 6 6 6-6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" />
            </svg>
          </summary>
          <div class="absolute bottom-full right-0 z-30 mb-2 w-48 rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30">
            <button
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="emit('download')"
            >
              Download current track
            </button>
          </div>
        </details>
      </div>
    </div>
    <p v-if="error" class="px-4 pb-2 text-xs text-rose-200 sm:px-6" role="alert">{{ error }}</p>
  </footer>
</template>
