<script setup lang="ts">
import { computed } from "vue";
import type { InputDevice } from "../../services/recording";
import type { RecordingState } from "../../services/recording-session";

const props = defineProps<{
  devices: InputDevice[];
  deviceId: string;
  state: RecordingState;
  beatsPerBar: number;
}>();

const emit = defineEmits<{
  "update:deviceId": [value: string];
  start: [];
  stop: [];
  cancel: [];
}>();

const busy = computed(() =>
  ["requesting", "countin", "recording", "uploading"].includes(props.state.phase)
);

const statusText = computed(() => {
  const state = props.state;
  switch (state.phase) {
    case "requesting":
      return "Waiting for microphone permission…";
    case "countin":
      return `Count-in ${Math.max(1, state.beat)}/${props.beatsPerBar}`;
    case "recording":
      return "Recording…";
    case "uploading":
      return "Saving take…";
    case "error":
      return state.message;
    default:
      return "";
  }
});

const levelPercent = computed(() => {
  const state = props.state;
  if (state.phase !== "recording" || !state.level) return 0;
  return Math.min(100, Math.round(state.level.peak * 100));
});

function onDeviceChange(event: Event) {
  emit("update:deviceId", (event.target as HTMLSelectElement).value);
}
</script>

<template>
  <div
    class="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2"
  >
    <label class="flex items-center gap-2 text-[11px] uppercase tracking-wider text-muted">
      Mic
      <select
        class="max-w-44 rounded-md border border-line bg-panel-raised px-2 py-1 text-xs normal-case tracking-normal text-primary"
        :value="deviceId"
        @change="onDeviceChange"
      >
        <option value="">Default microphone</option>
        <option v-for="device in devices" :key="device.deviceId" :value="device.deviceId">
          {{ device.label }}
        </option>
      </select>
    </label>

    <button
      v-if="state.phase === 'recording'"
      class="inline-flex items-center gap-1.5 rounded-md border border-rose-300/50 bg-rose-300/10 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-300/20"
      type="button"
      @click="emit('stop')"
    >
      <i aria-hidden="true" class="fa-solid fa-stop" />
      Stop
    </button>
    <button
      v-else-if="!busy"
      class="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs font-semibold text-muted transition-colors hover:border-accent/50 hover:text-primary"
      type="button"
      @click="emit('start')"
    >
      <i aria-hidden="true" class="fa-solid fa-microphone" />
      Record track
    </button>
    <button
      v-if="busy && state.phase !== 'uploading'"
      class="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:text-primary"
      type="button"
      @click="emit('cancel')"
    >
      Cancel
    </button>

    <div v-if="state.phase === 'recording'" class="flex items-center gap-2" aria-hidden="true">
      <span class="size-2.5 animate-pulse rounded-full bg-rose-400 motion-reduce:animate-none" />
      <div class="h-1.5 w-28 overflow-hidden rounded-full bg-line/60">
        <div
          class="h-full bg-rose-400 transition-[width] duration-75 motion-reduce:transition-none"
          :style="{ width: `${levelPercent}%` }"
        />
      </div>
    </div>

    <p
      :aria-live="state.phase === 'error' ? 'assertive' : 'polite'"
      class="text-xs"
      :class="state.phase === 'error' ? 'text-rose-200' : 'text-muted'"
      :role="state.phase === 'error' ? 'alert' : undefined"
    >
      {{ statusText }}
    </p>
  </div>
</template>
