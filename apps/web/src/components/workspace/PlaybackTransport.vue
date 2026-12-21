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
    pitchOffset?: number;
    masterVolume?: number;
    gridUnit?: "beats" | "seconds";
    canRedetectKey?: boolean;
    keyDetectionBusy?: boolean;
    keyDetectionError?: string;
  }>(),
  {
    trackLabel: "No track selected",
    loop: false,
    bpm: 120,
    timeSignature: "4/4",
    keyLabel: "C",
    pitchOffset: 0,
    masterVolume: 1,
    gridUnit: "beats",
    canRedetectKey: false,
    keyDetectionBusy: false,
    keyDetectionError: "",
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
  "reset-pitch": [];
  "redetect-key": [];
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
  <footer
    class="sticky bottom-0 z-20 border-t border-line bg-panel/95 shadow-[0_-12px_30px_rgba(0,0,0,0.28)] backdrop-blur"
  >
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
            <i aria-hidden="true" class="fa-solid fa-bars text-base" />
          </summary>
          <div
            class="menu-panel menu-panel-up absolute bottom-full left-0 z-30 mb-2 w-48 origin-bottom rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30"
          >
            <button
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="emit('download')"
            >
              Download current track
            </button>
            <button
              aria-label="Detect key again"
              class="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-muted hover:bg-panel-raised hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="!canRedetectKey || keyDetectionBusy"
              type="button"
              @click="emit('redetect-key')"
            >
              {{ keyDetectionBusy ? "Analyzing key…" : "Detect key again" }}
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
            <i aria-hidden="true" class="fa-solid fa-backward text-base" />
          </button>
          <button
            class="flex size-11 items-center justify-center rounded-full bg-accent text-canvas transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
            :aria-label="isPlaying ? 'Pause playback' : 'Play playback'"
            :disabled="!canPlay && !isPlaying"
            type="button"
            @click="togglePlayback"
          >
            <i v-if="isPlaying" aria-hidden="true" class="fa-solid fa-pause text-xl" />
            <i v-else aria-hidden="true" class="fa-solid fa-play ml-0.5 text-xl" />
          </button>
          <button
            aria-label="Forward 5 seconds"
            class="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel-raised hover:text-primary"
            type="button"
            @click="emit('forward')"
          >
            <i aria-hidden="true" class="fa-solid fa-forward text-base" />
          </button>
          <button
            class="flex size-9 items-center justify-center rounded-full border transition-colors"
            :class="
              loop
                ? 'border-accent bg-accent/10 text-accent'
                : 'border-transparent text-muted hover:bg-panel-raised hover:text-primary'
            "
            aria-label="Toggle loop"
            :aria-pressed="loop"
            type="button"
            @click="emit('toggle-loop')"
          >
            <i aria-hidden="true" class="fa-solid fa-repeat text-base" />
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
            class="flex size-6 items-center justify-center rounded border border-line hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="pitchOffset <= -12"
            type="button"
            @click="emit('pitch', -1)"
          >
            −
          </button>
          <button
            :aria-label="`Reset pitch to ${keyLabel}`"
            class="min-w-10 rounded px-1 text-center font-semibold text-primary hover:text-accent"
            type="button"
            @click="emit('reset-pitch')"
          >
            <span aria-live="polite">{{ keyLabel }}</span>
          </button>
          <button
            aria-label="Raise pitch"
            class="flex size-6 items-center justify-center rounded border border-line hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="pitchOffset >= 12"
            type="button"
            @click="emit('pitch', 1)"
          >
            +
          </button>
        </div>
        <div
          class="hidden items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-muted md:flex"
        >
          <span class="tabular-nums text-primary">{{ bpm }}</span>
          <span>BPM</span>
          <span>·</span>
          <span>{{ timeSignature }}</span>
        </div>
        <details class="group relative">
          <summary
            class="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-semibold text-muted hover:border-accent/50 hover:text-primary [&::-webkit-details-marker]:hidden"
          >
            Export
            <i
              aria-hidden="true"
              class="fa-solid fa-chevron-down text-sm transition-transform group-open:rotate-180"
            />
          </summary>
          <div
            class="menu-panel menu-panel-up absolute bottom-full right-0 z-30 mb-2 w-48 origin-bottom rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30"
          >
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
    <p v-if="keyDetectionError" class="px-4 pb-2 text-xs text-rose-200 sm:px-6" role="alert">
      {{ keyDetectionError }}
    </p>
  </footer>
</template>
