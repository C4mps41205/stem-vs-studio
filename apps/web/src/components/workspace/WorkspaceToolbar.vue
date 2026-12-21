<script setup lang="ts">
import { computed } from "vue";
import BaseButton from "../ui/BaseButton.vue";
import StatusBadge from "../ui/StatusBadge.vue";
import type { GridMark, GridUnit } from "../../composables/useTimelineGrid";
import type { ProjectDetails } from "../../services/projects";
import type { ClickSettings } from "../../services/timeline";

const props = defineProps<{
  project: ProjectDetails | null;
  loadState: "loading" | "ready" | "error";
  gridMarks: GridMark[];
  gridUnit: GridUnit;
  snapEnabled: boolean;
  bpm: number;
  timeSignature: string;
  zoom: number;
  loopStart: number;
  loopEnd: number;
  modelNotice: string;
  pitchNotice: string;
  playbackSaveNotice: string;
  workspaceNotice: string;
  clickSettings: ClickSettings;
  timelineSaving: boolean;
  timelineNotice: string;
  timelineError: string;
  tempoAnalysisLoading: boolean;
  tempoAnalysisError: string;
  tempoAnalysisNotice: string;
}>();

const emit = defineEmits<{
  (event: "reload"): void;
  (event: "update:gridUnit", value: GridUnit): void;
  (event: "update:snapEnabled", value: boolean): void;
  (event: "update:bpm", value: number): void;
  (event: "update:timeSignature", value: string): void;
  (event: "update:zoom", value: number): void;
  (event: "update:clickSettings", value: ClickSettings): void;
  (event: "saveTimeline"): void;
  (event: "clearLoop"): void;
  (event: "createTempoAnalysis"): void;
}>();

const gridUnitModel = computed({
  get: () => props.gridUnit,
  set: (v: GridUnit) => emit("update:gridUnit", v),
});
const snapModel = computed({
  get: () => props.snapEnabled,
  set: (v: boolean) => emit("update:snapEnabled", v),
});
const bpmModel = computed({ get: () => props.bpm, set: (v: number) => emit("update:bpm", v) });
const timeSignatureModel = computed({
  get: () => props.timeSignature,
  set: (v: string) => emit("update:timeSignature", v),
});

function setZoom(value: number) {
  emit("update:zoom", Math.min(4, Math.max(1, value)));
}
function updateClick<K extends keyof ClickSettings>(key: K, value: ClickSettings[K]) {
  emit("update:clickSettings", { ...props.clickSettings, [key]: value });
}
</script>

<template>
  <div class="flex flex-col gap-2 border-b border-line px-3 py-2 sm:px-5">
    <div class="flex flex-wrap items-center gap-2">
      <div class="flex min-w-0 items-center gap-2">
        <BaseButton :to="'/separate'" variant="primary">Separate Stems</BaseButton>
        <BaseButton
          :aria-busy="tempoAnalysisLoading"
          :disabled="tempoAnalysisLoading || loadState === 'loading'"
          class="min-w-[10.5rem]"
          variant="secondary"
          type="button"
          @click="emit('createTempoAnalysis')"
        >
          <i
            aria-hidden="true"
            :class="
              tempoAnalysisLoading
                ? 'fa-solid fa-circle-notch animate-spin'
                : 'fa-solid fa-gauge-high'
            "
            class="text-base"
          />
          {{ tempoAnalysisLoading ? "Analyzing…" : "Analyze Tempo" }}
        </BaseButton>
        <BaseButton
          aria-label="Reload project"
          :disabled="loadState === 'loading'"
          title="Reload project"
          type="button"
          variant="secondary"
          @click="emit('reload')"
        >
          <i aria-hidden="true" class="fa-solid fa-rotate-right text-base" />
        </BaseButton>
        <p class="ml-1 hidden min-w-0 items-center gap-2 text-xs text-muted sm:flex">
          <span class="truncate font-medium text-primary">{{ project?.name || "Project" }}</span>
          <StatusBadge v-if="project" :status="project.status" />
        </p>
      </div>
      <div class="flex min-w-0 flex-1 items-center gap-2 lg:justify-end">
        <div
          aria-label="Time ruler"
          class="relative h-7 min-w-0 flex-1 overflow-hidden rounded-md border border-line bg-panel-raised/40 lg:max-w-xl"
          role="group"
        >
          <span
            v-for="(mark, index) in gridMarks"
            :key="index"
            class="absolute top-0 flex h-full items-center border-l pl-1 text-[9px] tabular-nums text-muted"
            :class="mark.major ? 'border-line/70' : 'border-line/30'"
            :style="{ left: `${mark.fraction * 100}%` }"
          >
            {{ mark.label ?? "" }}
          </span>
          <span
            aria-hidden="true"
            class="absolute inset-y-0 w-px bg-accent-strong"
            :style="{ left: 'calc(var(--svs-progress, 0) * 100%)' }"
          />
        </div>
        <details class="relative shrink-0">
          <summary
            aria-label="Timeline settings"
            class="flex size-8 cursor-pointer list-none items-center justify-center rounded-md border border-line text-muted hover:text-primary [&::-webkit-details-marker]:hidden"
          >
            <i aria-hidden="true" class="fa-solid fa-gear text-base" />
          </summary>
          <div
            class="menu-panel absolute right-0 top-full z-20 mt-1 w-64 origin-top rounded-lg border border-line bg-panel p-2 text-xs"
          >
            <p class="px-1 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
              Grid units
            </p>
            <button
              class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="gridUnitModel = 'beats'"
            >
              <span class="w-3 text-accent">{{ gridUnit === "beats" ? "✓" : "" }}</span>Beats and
              measures
            </button>
            <button
              class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="gridUnitModel = 'seconds'"
            >
              <span class="w-3 text-accent">{{ gridUnit === "seconds" ? "✓" : "" }}</span>Minutes
              and seconds
            </button>
            <label class="mt-1 flex items-center gap-2 border-t border-line px-2 py-1.5 text-muted"
              ><input v-model="snapModel" class="accent-accent" type="checkbox" />Snap to
              grid</label
            >
            <div class="mt-1 grid gap-1 border-t border-line px-2 py-1.5 text-muted">
              <label class="flex items-center justify-between gap-2"
                ><span>BPM</span
                ><input
                  v-model.number="bpmModel"
                  class="w-20 rounded border border-line bg-canvas px-1 text-right text-primary"
                  max="240"
                  min="40"
                  type="number"
              /></label>
              <label class="flex items-center justify-between gap-2"
                ><span>Time sig.</span
                ><input
                  v-model="timeSignatureModel"
                  class="w-20 rounded border border-line bg-canvas px-1 text-right text-primary"
                  placeholder="4/4"
              /></label>
            </div>
            <div class="mt-1 grid gap-1 border-t border-line px-2 py-1.5 text-muted">
              <p class="text-[10px] font-semibold uppercase tracking-wider text-muted">Click</p>
              <label class="flex items-center justify-between gap-2"
                ><span>Timbre</span>
                <select
                  class="w-24 rounded border border-line bg-canvas px-1 text-primary"
                  :value="clickSettings.timbre"
                  @change="
                    updateClick(
                      'timbre',
                      ($event.target as HTMLSelectElement).value as ClickSettings['timbre']
                    )
                  "
                >
                  <option value="click">Click</option>
                  <option value="beep">Beep</option>
                  <option value="wood">Wood</option>
                </select>
              </label>
              <label class="flex items-center justify-between gap-2"
                ><span>Subdivision</span>
                <select
                  class="w-24 rounded border border-line bg-canvas px-1 text-primary"
                  :value="clickSettings.subdivision"
                  @change="
                    updateClick(
                      'subdivision',
                      ($event.target as HTMLSelectElement).value as ClickSettings['subdivision']
                    )
                  "
                >
                  <option value="1">1/4</option>
                  <option value="2">1/8</option>
                  <option value="4">1/16</option>
                </select>
              </label>
              <label class="flex items-center justify-between gap-2"
                ><span>Count-in bars</span
                ><input
                  class="w-24 rounded border border-line bg-canvas px-1 text-right text-primary"
                  max="4"
                  min="0"
                  type="number"
                  :value="clickSettings.countInBars"
                  @input="
                    updateClick('countInBars', Number(($event.target as HTMLInputElement).value))
                  "
              /></label>
              <label class="flex items-center gap-2"
                ><input
                  class="accent-accent"
                  type="checkbox"
                  :checked="clickSettings.accent"
                  @change="updateClick('accent', ($event.target as HTMLInputElement).checked)"
                />Accent bar start</label
              >
              <button
                class="mt-1 rounded border border-line px-2 py-1.5 text-left text-primary hover:bg-panel-raised disabled:opacity-50"
                :disabled="timelineSaving"
                type="button"
                @click="emit('saveTimeline')"
              >
                {{ timelineSaving ? "Saving…" : "Save timeline settings" }}
              </button>
            </div>
            <button
              class="mt-1 block w-full rounded border-t border-line px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="setZoom(1)"
            >
              Reset zoom
            </button>
            <button
              class="block w-full rounded px-2 py-1.5 text-left text-muted hover:bg-panel-raised hover:text-primary disabled:opacity-40"
              :disabled="loopEnd <= loopStart"
              type="button"
              @click="emit('clearLoop')"
            >
              Clear loop
            </button>
          </div>
        </details>
        <button
          aria-label="Zoom out"
          class="flex size-8 items-center justify-center rounded-md border border-line text-muted hover:text-primary disabled:opacity-40"
          :disabled="zoom <= 1"
          type="button"
          @click="setZoom(zoom - 0.5)"
        >
          -
        </button>
        <button
          aria-label="Zoom in"
          class="flex size-8 items-center justify-center rounded-md border border-line text-muted hover:text-primary disabled:opacity-40"
          :disabled="zoom >= 4"
          type="button"
          @click="setZoom(zoom + 0.5)"
        >
          +
        </button>
      </div>
    </div>
    <p
      v-if="modelNotice"
      class="rounded-lg border border-amber-300/20 bg-amber-200/5 px-3 py-2 text-xs text-amber-100"
      role="status"
    >
      {{ modelNotice }}
    </p>
    <p
      v-if="pitchNotice"
      class="rounded-lg border border-amber-300/20 bg-amber-200/5 px-3 py-2 text-xs text-amber-100"
      role="status"
    >
      {{ pitchNotice }}
    </p>
    <p
      v-if="playbackSaveNotice"
      class="rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2 text-xs text-rose-100"
      role="status"
    >
      {{ playbackSaveNotice }}
    </p>
    <p
      v-if="workspaceNotice"
      class="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted"
      role="status"
    >
      {{ workspaceNotice }}
    </p>
    <p
      v-if="timelineNotice"
      class="rounded-lg border border-emerald-300/20 bg-emerald-200/5 px-3 py-2 text-xs text-emerald-100"
      role="status"
    >
      {{ timelineNotice }}
    </p>
    <p
      v-if="timelineError"
      class="rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2 text-xs text-rose-100"
      role="alert"
    >
      {{ timelineError }}
    </p>
    <p
      v-if="tempoAnalysisError"
      class="rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2 text-xs text-rose-100"
      role="alert"
    >
      {{ tempoAnalysisError }}
    </p>
    <p
      v-if="tempoAnalysisNotice"
      class="rounded-lg border border-emerald-300/20 bg-emerald-200/5 px-3 py-2 text-xs text-emerald-100"
      role="status"
    >
      {{ tempoAnalysisNotice }}
    </p>
  </div>
</template>
