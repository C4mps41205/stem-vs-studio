<script setup lang="ts">
import type { ComponentPublicInstance } from "vue";
import AudioTrackRow from "./AudioTrackRow.vue";
import type { GridMark } from "../../composables/useTimelineGrid";
import type { TrackPlaybackControls } from "../../services/audio-playback";
import type { WorkspaceTrack } from "../../services/workspace";

const props = defineProps<{
  tracks: WorkspaceTrack[];
  gridMarks: GridMark[];
  globalSelection: { start: number; end: number } | null;
  selectedTrackId: string | null;
  downloadingTrackId: string | null;
  timelineWidthPx: number;
  timelineScroll: { canScrollLeft: boolean; canScrollRight: boolean };
  controlsFor: (trackId: string) => TrackPlaybackControls;
  viewportRef: (element: Element | null) => void;
}>();

const emit = defineEmits<{
  (event: "scroll"): void;
  (event: "scrollTimeline", direction: -1 | 1): void;
  (event: "rulerDown", payload: PointerEvent): void;
  (event: "rulerMove", payload: PointerEvent): void;
  (event: "rulerUp", payload: PointerEvent): void;
  (event: "audioElement", track: WorkspaceTrack, element: HTMLAudioElement | null): void;
  (event: "delete", track: WorkspaceTrack): void;
  (event: "download", track: WorkspaceTrack): void;
  (event: "ended", track: WorkspaceTrack): void;
  (event: "mediaError", track: WorkspaceTrack): void;
  (event: "mediaReady", track: WorkspaceTrack): void;
  (event: "metadata", track: WorkspaceTrack, duration: number): void;
  (event: "mute", track: WorkspaceTrack): void;
  (event: "pan", track: WorkspaceTrack, value: number): void;
  (event: "rename", track: WorkspaceTrack, name: string): void;
  (event: "retry", track: WorkspaceTrack): void;
  (event: "seek", track: WorkspaceTrack, fraction: number): void;
  (event: "select", track: WorkspaceTrack): void;
  (event: "selectCommit", start: number, end: number): void;
  (event: "selectMove", fraction: number): void;
  (event: "selectStart", fraction: number): void;
  (event: "solo", track: WorkspaceTrack): void;
  (event: "timeUpdate", track: WorkspaceTrack, time: number): void;
  (event: "volume", track: WorkspaceTrack, value: number): void;
}>();

function handleViewportRef(element: Element | ComponentPublicInstance | null) {
  props.viewportRef(element instanceof Element ? element : null);
}
</script>

<template>
  <div class="flex items-center justify-between gap-2 px-3 pt-2 sm:px-5">
    <p class="text-[11px] uppercase tracking-wider text-muted">
      {{ tracks.length }} {{ tracks.length === 1 ? "track" : "tracks" }} · source, metronome, stems
      and takes
    </p>
    <div
      v-if="timelineScroll.canScrollLeft || timelineScroll.canScrollRight"
      class="flex items-center gap-2"
    >
      <button
        aria-label="Scroll timeline left"
        class="flex size-8 items-center justify-center rounded-md border border-line text-muted transition-colors hover:border-accent/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!timelineScroll.canScrollLeft"
        type="button"
        @click="emit('scrollTimeline', -1)"
      >
        <i aria-hidden="true" class="fa-solid fa-chevron-left text-base" />
      </button>
      <button
        aria-label="Scroll timeline right"
        class="flex size-8 items-center justify-center rounded-md border border-line text-muted transition-colors hover:border-accent/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!timelineScroll.canScrollRight"
        type="button"
        @click="emit('scrollTimeline', 1)"
      >
        <i aria-hidden="true" class="fa-solid fa-chevron-right text-base" />
      </button>
    </div>
  </div>

  <div
    :ref="handleViewportRef"
    aria-describedby="timeline-scroll-help"
    aria-label="Scrollable audio timeline"
    class="mt-1 touch-pan-x overflow-x-auto overscroll-x-contain border-y border-line bg-panel focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
    role="region"
    tabindex="0"
    @scroll="emit('scroll')"
  >
    <div class="min-w-[54rem]" :style="{ minWidth: `${timelineWidthPx}px` }">
      <div class="grid grid-cols-[15rem_minmax(0,1fr)] bg-panel-raised/30">
        <p
          class="sticky left-0 z-10 border-r border-line bg-panel-raised px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted"
        >
          Tracks
        </p>
        <div
          aria-label="Timeline ruler"
          class="relative h-8 cursor-crosshair touch-none"
          role="group"
          @pointerdown="emit('rulerDown', $event)"
          @pointermove="emit('rulerMove', $event)"
          @pointerup="emit('rulerUp', $event)"
        >
          <span
            v-for="(mark, index) in gridMarks"
            :key="index"
            class="absolute top-0 flex h-full items-center border-l pl-1 text-[9px] tabular-nums text-muted"
            :class="mark.major ? 'border-line' : 'border-line/30'"
            :style="{ left: `${mark.fraction * 100}%` }"
          >
            {{ mark.label ?? "" }}
          </span>
          <div
            v-if="globalSelection"
            aria-hidden="true"
            class="absolute inset-y-0 border-x border-accent/60 bg-accent/20"
            :style="{
              left: `${globalSelection.start * 100}%`,
              width: `${(globalSelection.end - globalSelection.start) * 100}%`,
            }"
          />
        </div>
      </div>

      <div class="relative">
        <AudioTrackRow
          v-for="track in tracks"
          :key="track.id"
          :download-busy="downloadingTrackId === track.id"
          :grid-marks="gridMarks"
          :muted="controlsFor(track.id).muted"
          :pan="controlsFor(track.id).pan"
          :selected="selectedTrackId === track.id"
          :solo="controlsFor(track.id).solo"
          :track="track"
          :volume="controlsFor(track.id).volume"
          @audio-element="emit('audioElement', track, $event)"
          @delete="emit('delete', track)"
          @download="emit('download', track)"
          @ended="emit('ended', track)"
          @media-error="emit('mediaError', track)"
          @media-ready="emit('mediaReady', track)"
          @metadata="emit('metadata', track, $event)"
          @mute="emit('mute', track)"
          @pan="emit('pan', track, $event)"
          @rename="emit('rename', track, $event)"
          @retry="emit('retry', track)"
          @seek="emit('seek', track, $event)"
          @select="emit('select', track)"
          @select-commit="(start, end) => emit('selectCommit', start, end)"
          @select-move="emit('selectMove', $event)"
          @select-start="emit('selectStart', $event)"
          @solo="emit('solo', track)"
          @time-update="emit('timeUpdate', track, $event)"
          @volume="emit('volume', track, $event)"
        />
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 left-[15rem] right-0 z-[5]"
        >
          <div
            v-if="globalSelection"
            class="absolute inset-y-0 border-x border-accent/60 bg-accent/15"
            :style="{
              left: `${globalSelection.start * 100}%`,
              width: `${(globalSelection.end - globalSelection.start) * 100}%`,
            }"
          />
          <span
            class="absolute inset-y-0 w-px bg-accent-strong"
            :style="{ left: 'calc(var(--svs-progress, 0) * 100%)' }"
          />
        </div>
      </div>
    </div>
  </div>

  <p id="timeline-scroll-help" class="px-3 pt-2 text-[11px] text-muted sm:px-5">
    Swipe or use the arrows to move the timeline. Click a waveform to seek; drag to set a loop
    region.
  </p>
</template>
