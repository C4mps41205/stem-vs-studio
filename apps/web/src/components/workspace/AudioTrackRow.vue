<script setup lang="ts">
import type { ComponentPublicInstance } from "vue";
import WaveformDisplay from "./WaveformDisplay.vue";
import type { WorkspaceTrack } from "../../services/workspace";

defineProps<{
  track: WorkspaceTrack;
  selected: boolean;
  currentTime: number;
  duration: number;
  muted: boolean;
  solo: boolean;
  volume: number;
  downloadBusy: boolean;
}>();

const emit = defineEmits<{
  select: [];
  "audio-element": [element: HTMLAudioElement | null];
  "time-update": [currentTime: number];
  metadata: [duration: number];
  ended: [];
  "media-error": [];
  mute: [];
  solo: [];
  volume: [value: number];
  retry: [];
  download: [];
}>();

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
</script>

<template>
  <article
    class="grid grid-cols-[15rem_minmax(0,1fr)] border-t border-line"
    :class="selected ? 'border-l-2 border-l-accent bg-accent/[0.04]' : 'border-l-2 border-l-transparent bg-panel'"
  >
    <div
      class="sticky left-0 z-10 flex min-w-0 flex-col justify-center gap-3 border-r border-line p-4"
      :class="selected ? 'bg-panel-raised' : 'bg-panel'"
    >
      <div class="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          class="flex size-9 shrink-0 items-center justify-center rounded-lg border border-line bg-panel-raised text-xs font-semibold text-accent"
        >
          {{ track.kind === "source" ? "MIX" : track.name.slice(0, 2).toUpperCase() }}
        </span>
        <div class="min-w-0">
          <button
            class="block max-w-full truncate text-left text-sm font-semibold text-primary hover:text-accent"
            :aria-pressed="selected"
            type="button"
            @click="emit('select')"
          >
            {{ track.name }}
          </button>
          <p class="mt-1 text-[11px] uppercase tracking-wider text-muted">
            {{ track.kind === "source" ? "Original mix" : "Spleeter stem" }}
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          class="min-h-11 rounded-md border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-accent"
          :class="muted ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:text-primary'"
          :aria-label="`${muted ? 'Unmute' : 'Mute'} ${track.name}`"
          :aria-pressed="muted"
          type="button"
          @click="emit('mute')"
        >
          {{ muted ? "Unmute" : "Mute" }}
        </button>
        <button
          class="min-h-11 rounded-md border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-accent"
          :class="solo ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:text-primary'"
          :aria-label="`${solo ? 'Unsolo' : 'Solo'} ${track.name}`"
          :aria-pressed="solo"
          type="button"
          @click="emit('solo')"
        >
          Solo
        </button>
        <button
          v-if="track.kind === 'stem'"
          class="min-h-11 rounded-md border border-line px-3 text-xs font-semibold text-muted transition-colors hover:border-accent/50 hover:text-primary disabled:cursor-wait disabled:opacity-50"
          :aria-label="`Download ${track.name} stem`"
          :disabled="downloadBusy"
          type="button"
          @click="emit('download')"
        >
          {{ downloadBusy ? "Preparing..." : "Download" }}
        </button>
      </div>

      <label class="flex items-center gap-3 text-xs text-muted">
        <span>Volume</span>
        <input
          class="min-w-0 flex-1 accent-accent"
          :aria-label="`Volume for ${track.name}`"
          max="100"
          min="0"
          :value="Math.round(volume * 100)"
          type="range"
          @input="onVolumeChange"
        />
        <span class="w-8 text-right tabular-nums">{{ Math.round(volume * 100) }}</span>
      </label>
    </div>

    <div class="flex min-w-0 flex-col justify-center gap-2 p-4">
      <WaveformDisplay
        :label="track.name"
        :peaks="track.waveform?.peaks ?? null"
        :progress="duration > 0 ? currentTime / duration : 0"
        :unavailable-message="track.waveformState === 'loading' ? 'Loading waveform…' : track.waveformError || 'Waveform unavailable; playback can still work.'"
      />
      <div class="flex min-h-5 items-center justify-between gap-3 text-xs text-muted">
        <p v-if="track.mediaState === 'loading'" role="status">Loading audio…</p>
        <p v-else-if="track.mediaState === 'unavailable'" role="status">Audio unavailable</p>
        <p v-else-if="track.mediaState === 'error'" class="text-rose-200" role="alert">
          {{ track.mediaError || "Audio could not be loaded." }}
        </p>
        <p v-else>{{ track.kind === "source" ? "Source" : track.name }}</p>
        <button
          v-if="track.fileId && (track.mediaState === 'unavailable' || track.mediaState === 'error')"
          class="shrink-0 font-semibold text-accent underline-offset-4 hover:underline"
          type="button"
          @click="emit('retry')"
        >
          Reload audio
        </button>
        <p v-if="track.downloadError" class="truncate text-rose-200" role="alert">{{ track.downloadError }}</p>
      </div>
    </div>

    <audio
      :ref="setAudioElement"
      aria-hidden="true"
      class="sr-only"
      preload="metadata"
      :src="track.mediaUrl ?? undefined"
      tabindex="-1"
      @ended="emit('ended')"
      @error="emit('media-error')"
      @loadedmetadata="onMetadata"
      @timeupdate="onTimeUpdate"
    />
  </article>
</template>
