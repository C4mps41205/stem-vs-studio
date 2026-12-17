<script setup lang="ts">
const props = defineProps<{
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  error: string;
  canPlay: boolean;
}>();

const emit = defineEmits<{
  play: [];
  pause: [];
  seek: [value: number];
}>();

function formatTime(seconds: number): string {
  const wholeSeconds = Math.floor(Math.max(0, seconds));
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = wholeSeconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function onSeek(event: Event) {
  const input = event.currentTarget;
  if (input instanceof HTMLInputElement) emit("seek", Number(input.value));
}

function togglePlayback() {
  if (props.isPlaying) emit("pause");
  else emit("play");
}
</script>

<template>
  <footer class="sticky bottom-0 z-10 border-t border-line bg-panel/95 px-4 py-3 shadow-[0_-12px_30px_rgba(0,0,0,0.28)] backdrop-blur sm:px-8">
    <div class="mx-auto flex max-w-screen-2xl items-center gap-4">
      <button
        class="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-canvas transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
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
      <span class="hidden w-12 shrink-0 text-right text-xs tabular-nums text-primary sm:block">{{ formatTime(currentTime) }}</span>
      <input
        class="min-w-0 flex-1 accent-accent"
        aria-label="Seek through the song"
        :disabled="duration <= 0"
        :max="duration"
        min="0"
        :value="currentTime"
        type="range"
        @input="onSeek"
      />
      <span class="w-12 shrink-0 text-xs tabular-nums text-muted">{{ formatTime(duration) }}</span>
      <span v-if="error" class="hidden max-w-sm truncate text-xs text-rose-200 md:block" role="alert">
        {{ error }}
      </span>
    </div>
    <p v-if="error" class="mx-auto mt-2 max-w-screen-2xl text-xs text-rose-200 md:hidden" role="alert">
      {{ error }}
    </p>
  </footer>
</template>
