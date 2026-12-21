<script setup lang="ts">
import { ref, type ComponentPublicInstance } from "vue";
import AudioTrackRow from "./AudioTrackRow.vue";
import TrackChordPanel from "./TrackChordPanel.vue";
import type { GridMark } from "../../composables/useTimelineGrid";
import type { TrackChordState } from "../../composables/useTrackChords";
import type { TrackPlaybackControls } from "../../services/audio-playback";
import type { WorkspaceTrack } from "../../services/workspace";
import type { TimelineMarker, GuideCue } from "../../services/timeline";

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
  markers: TimelineMarker[];
  guideCues: GuideCue[];
  durationMs: number;
  timelineLoading: boolean;
  chordPanelTrackId: string | null;
  chordStateFor: (track: WorkspaceTrack) => TrackChordState;
  currentTime: number;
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
  (event: "markerMove", markerId: string, positionMs: number): void;
  (event: "cueMove", cueId: string, startMs: number): void;
  (event: "addMarker", positionMs: number): void;
  (event: "viewChords", track: WorkspaceTrack): void;
  (event: "closeChords", track: WorkspaceTrack): void;
  (event: "reanalyzeChords", track: WorkspaceTrack): void;
}>();

const drag = ref<{
  kind: "marker" | "cue";
  id: string;
  startClientX: number;
  originMs: number;
  moved: boolean;
} | null>(null);
const dragPreviewMs = ref<number | null>(null);

function handleViewportRef(element: Element | ComponentPublicInstance | null) {
  props.viewportRef(element instanceof Element ? element : null);
}

function msToPercent(ms: number): number {
  if (props.durationMs <= 0) return 0;
  return Math.min(100, Math.max(0, (ms / props.durationMs) * 100));
}

function positionFromPointer(event: PointerEvent): number {
  const el = (event.currentTarget as HTMLElement).closest(
    "[data-timeline-lane]"
  ) as HTMLElement | null;
  const target = el ?? (event.currentTarget as HTMLElement);
  const rect = target.getBoundingClientRect();
  if (rect.width <= 0 || props.durationMs <= 0) return 0;
  const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  return Math.round(fraction * props.durationMs);
}

function onMarkerPointerDown(event: PointerEvent, markerId: string, originMs: number) {
  if (event.button !== 0) return;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  drag.value = {
    kind: "marker",
    id: markerId,
    startClientX: event.clientX,
    originMs,
    moved: false,
  };
  dragPreviewMs.value = originMs;
}

function onCuePointerDown(event: PointerEvent, cueId: string, originMs: number) {
  if (event.button !== 0) return;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  drag.value = { kind: "cue", id: cueId, startClientX: event.clientX, originMs, moved: false };
  dragPreviewMs.value = originMs;
}

function onLanePointerMove(event: PointerEvent) {
  if (!drag.value) return;
  if (Math.abs(event.clientX - drag.value.startClientX) > 3) drag.value.moved = true;
  if (!drag.value.moved) return;
  dragPreviewMs.value = positionFromPointer(event);
}

function onLanePointerUp(_event: PointerEvent) {
  if (!drag.value) return;
  const current = drag.value;
  const preview = dragPreviewMs.value ?? current.originMs;
  drag.value = null;
  dragPreviewMs.value = null;
  if (!current.moved) return;
  if (current.kind === "marker") emit("markerMove", current.id, preview);
  else emit("cueMove", current.id, preview);
}

function onRulerDoubleClick(event: MouseEvent) {
  const target = event.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  if (rect.width <= 0 || props.durationMs <= 0) return;
  const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  emit("addMarker", Math.round(fraction * props.durationMs));
}

function displayMs(markerOrCue: { positionMs?: number; startMs?: number; id: string }) {
  if (drag.value && drag.value.id === markerOrCue.id && dragPreviewMs.value != null)
    return dragPreviewMs.value;
  return markerOrCue.positionMs ?? markerOrCue.startMs ?? 0;
}
</script>

<template>
  <div class="flex items-center justify-between gap-2 px-3 pt-2 sm:px-5">
    <p class="text-[11px] uppercase tracking-wider text-muted">
      {{ tracks.length }} {{ tracks.length === 1 ? "track" : "tracks" }} · source, metronome, stems
      and takes
    </p>
    <div class="flex items-center gap-2">
      <span v-if="timelineLoading" class="text-[11px] text-muted" role="status"
        >Loading timeline…</span
      >
      <button
        class="rounded-md border border-line px-2 py-1 text-[11px] text-muted transition-colors hover:border-accent/50 hover:text-primary"
        type="button"
        @click="emit('addMarker', 0)"
      >
        + Marker
      </button>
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
          data-timeline-lane
          aria-label="Timeline ruler"
          class="relative h-8 cursor-crosshair touch-none"
          role="group"
          @pointerdown="emit('rulerDown', $event)"
          @pointermove="emit('rulerMove', $event)"
          @pointerup="emit('rulerUp', $event)"
          @dblclick="onRulerDoubleClick"
        >
          <span
            v-for="(mark, index) in gridMarks"
            :key="index"
            class="absolute top-0 flex h-full items-center border-l pl-1 text-[9px] tabular-nums text-muted"
            :class="mark.major ? 'border-line' : 'border-line/30'"
            :style="{ left: `${mark.fraction * 100}%` }"
            >{{ mark.label ?? "" }}</span
          >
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

      <div class="grid grid-cols-[15rem_minmax(0,1fr)] border-t border-line/60 bg-panel-raised/20">
        <p
          class="sticky left-0 z-10 border-r border-line bg-panel-raised/80 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted"
        >
          Markers
        </p>
        <div
          data-timeline-lane
          class="relative h-8 touch-none"
          role="group"
          aria-label="Timeline markers"
          @pointermove="onLanePointerMove"
          @pointerup="onLanePointerUp"
        >
          <button
            v-for="marker in markers"
            :key="marker.id"
            type="button"
            class="absolute top-1 flex -translate-x-1/2 items-center gap-1 rounded border border-amber-300/40 bg-amber-200/10 px-1.5 py-0.5 text-[9px] text-amber-100 transition-[transform,opacity] duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent"
            :style="{ left: `${msToPercent(displayMs(marker))}%` }"
            :aria-label="`Marker ${marker.label} at ${marker.positionMs} milliseconds. Drag to move.`"
            @pointerdown="onMarkerPointerDown($event, marker.id, marker.positionMs)"
            @pointermove="onLanePointerMove"
            @pointerup="onLanePointerUp"
          >
            <span class="h-3 w-px bg-amber-300/70" aria-hidden="true" />
            <span class="max-w-24 truncate">{{ marker.label }}</span>
          </button>
          <span
            v-if="markers.length === 0"
            class="pointer-events-none absolute inset-y-0 left-2 flex items-center text-[10px] text-muted"
            >Double-click the ruler or press + Marker</span
          >
        </div>
      </div>

      <div class="grid grid-cols-[15rem_minmax(0,1fr)] border-t border-line/60 bg-panel-raised/10">
        <p
          class="sticky left-0 z-10 border-r border-line bg-panel-raised/70 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted"
        >
          Guide cues
        </p>
        <div
          data-timeline-lane
          class="relative h-8 touch-none"
          role="group"
          aria-label="Guide cues"
          @pointermove="onLanePointerMove"
          @pointerup="onLanePointerUp"
        >
          <button
            v-for="cue in guideCues"
            :key="cue.id"
            type="button"
            class="absolute top-1 flex -translate-x-1/2 items-center rounded border border-sky-300/40 bg-sky-200/10 px-1.5 py-0.5 text-[9px] text-sky-100 transition-[transform,opacity] duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent"
            :style="{ left: `${msToPercent(displayMs(cue))}%` }"
            :aria-label="`Guide cue at ${cue.startMs} milliseconds. Drag to move.`"
            @pointerdown="onCuePointerDown($event, cue.id, cue.startMs)"
            @pointermove="onLanePointerMove"
            @pointerup="onLanePointerUp"
          >
            Cue
          </button>
          <span
            v-if="guideCues.length === 0"
            class="pointer-events-none absolute inset-y-0 left-2 flex items-center text-[10px] text-muted"
            >Guide cues appear when the timeline version includes them.</span
          >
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
          @ruler-down="emit('rulerDown', $event)"
          @ruler-move="emit('rulerMove', $event)"
          @ruler-up="emit('rulerUp', $event)"
          @seek="emit('seek', track, $event)"
          @select="emit('select', track)"
          @select-commit="(start, end) => emit('selectCommit', start, end)"
          @select-move="emit('selectMove', $event)"
          @select-start="emit('selectStart', $event)"
          @solo="emit('solo', track)"
          @time-update="emit('timeUpdate', track, $event)"
          @view-chords="emit('viewChords', track)"
          @volume="emit('volume', track, $event)"
        >
          <template v-if="chordPanelTrackId === track.id" #chords>
            <TrackChordPanel
              :current-time="currentTime"
              :state="chordStateFor(track)"
              :track="track"
              @close="emit('closeChords', track)"
              @reanalyze="emit('reanalyzeChords', track)"
            />
          </template>
        </AudioTrackRow>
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
    region. Drag markers/cues to move them (snap applies). Double-click the ruler to add a marker.
  </p>
</template>
