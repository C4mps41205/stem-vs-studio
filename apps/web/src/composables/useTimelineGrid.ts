import { computed, ref, watch, type Ref } from "vue";

export type GridUnit = "beats" | "seconds";
export type GridMark = { fraction: number; major: boolean; label: string | null };

const GRID_UNIT_STORAGE_KEY = "svs.gridUnit";
const SNAP_STORAGE_KEY = "svs.snap";

function readStoredGridUnit(): GridUnit {
  try {
    return localStorage.getItem(GRID_UNIT_STORAGE_KEY) === "seconds" ? "seconds" : "beats";
  } catch {
    return "beats";
  }
}

function readStoredSnap(): boolean {
  try {
    return localStorage.getItem(SNAP_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function useTimelineGrid(options: {
  duration: Ref<number>;
  bpm: Ref<number>;
  timeSignature: Ref<string>;
}) {
  const { duration, bpm, timeSignature } = options;
  const zoom = ref(1);
  const timelineViewport = ref<HTMLElement | null>(null);
  const timelineScroll = ref({ canScrollLeft: false, canScrollRight: false });
  const gridUnit = ref<GridUnit>(readStoredGridUnit());
  const snapEnabled = ref<boolean>(readStoredSnap());
  let timelineResizeObserver: ResizeObserver | null = null;

  watch(gridUnit, (value) => {
    try {
      localStorage.setItem(GRID_UNIT_STORAGE_KEY, value);
    } catch {
      /* storage unavailable */
    }
  });

  watch(snapEnabled, (value) => {
    try {
      localStorage.setItem(SNAP_STORAGE_KEY, String(value));
    } catch {
      /* storage unavailable */
    }
  });

  const timelineWidthPx = computed(() => Math.round(864 * zoom.value));

  const beatsPerBar = computed(() => {
    const numerator = Number(timeSignature.value.split("/")[0]);
    return Number.isFinite(numerator) && numerator > 0 ? numerator : 4;
  });

  const effectiveBpm = computed(() =>
    Number.isFinite(bpm.value) && bpm.value > 0 ? bpm.value : 120
  );

  function formatClock(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  }

  const gridMarks = computed<GridMark[]>(() => {
    const total = duration.value;
    if (total <= 0) return [];
    const pxPerSecond = timelineWidthPx.value / total;
    const marks: GridMark[] = [];

    if (gridUnit.value === "beats") {
      const beatSeconds = 60 / effectiveBpm.value;
      const barSeconds = beatSeconds * beatsPerBar.value;
      const pxPerBeat = beatSeconds * pxPerSecond;
      const pxPerBar = barSeconds * pxPerSecond;
      const labelSteps = [1, 2, 4, 8, 16, 32];
      const labelStep = labelSteps.find((step) => pxPerBar * step >= 64) ?? 32;
      const showBeats = pxPerBeat >= 14;
      const totalBars = Math.ceil(total / barSeconds);
      for (let bar = 0; bar <= totalBars; bar += 1) {
        const time = bar * barSeconds;
        if (time > total + 1e-6) break;
        marks.push({
          fraction: Math.min(1, time / total),
          major: true,
          label: bar % labelStep === 0 ? String(bar + 1) : null,
        });
        if (showBeats) {
          for (let beat = 1; beat < beatsPerBar.value; beat += 1) {
            const beatTime = time + beat * beatSeconds;
            if (beatTime > total) break;
            marks.push({ fraction: beatTime / total, major: false, label: null });
          }
        }
      }
    } else {
      const steps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600];
      const step = steps.find((value) => value * pxPerSecond >= 64) ?? 600;
      const subStep = steps.find((value) => value * pxPerSecond >= 16) ?? step;
      for (let time = 0; time <= total + 1e-6; time += subStep) {
        const isLabel = Math.abs(time % step) < 1e-6;
        marks.push({
          fraction: Math.min(1, time / total),
          major: isLabel,
          label: isLabel ? formatClock(time) : null,
        });
      }
    }
    return marks;
  });

  const snapStepSeconds = computed(() => {
    const total = duration.value;
    if (total <= 0) return 0;
    const pxPerSecond = timelineWidthPx.value / total;
    if (gridUnit.value === "beats") {
      const beatSeconds = 60 / effectiveBpm.value;
      return beatSeconds * pxPerSecond >= 14 ? beatSeconds : beatSeconds * beatsPerBar.value;
    }
    const steps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600];
    return steps.find((value) => value * pxPerSecond >= 64) ?? 600;
  });

  function snapTime(value: number): number {
    if (!snapEnabled.value || snapStepSeconds.value <= 0) return value;
    const step = snapStepSeconds.value;
    return Math.round(value / step) * step;
  }

  function updateTimelineScroll() {
    const viewport = timelineViewport.value;
    if (!viewport) {
      timelineScroll.value = { canScrollLeft: false, canScrollRight: false };
      return;
    }
    timelineScroll.value = {
      canScrollLeft: viewport.scrollLeft > 1,
      canScrollRight: viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1,
    };
  }

  function observeTimelineViewport() {
    timelineResizeObserver?.disconnect();
    const viewport = timelineViewport.value;
    if (!viewport) return;

    if (typeof ResizeObserver !== "undefined") {
      timelineResizeObserver = new ResizeObserver(updateTimelineScroll);
      timelineResizeObserver.observe(viewport);
      if (viewport.firstElementChild instanceof HTMLElement) {
        timelineResizeObserver.observe(viewport.firstElementChild);
      }
    }
    updateTimelineScroll();
  }

  function scrollTimeline(direction: -1 | 1) {
    const viewport = timelineViewport.value;
    if (!viewport) return;
    viewport.scrollBy({
      left: direction * Math.max(viewport.clientWidth * 0.75, 240),
      behavior: "smooth",
    });
  }

  function disposeTimeline() {
    timelineResizeObserver?.disconnect();
    timelineResizeObserver = null;
  }

  return {
    zoom,
    timelineViewport,
    timelineScroll,
    gridUnit,
    snapEnabled,
    timelineWidthPx,
    beatsPerBar,
    effectiveBpm,
    formatClock,
    gridMarks,
    snapStepSeconds,
    snapTime,
    updateTimelineScroll,
    observeTimelineViewport,
    scrollTimeline,
    disposeTimeline,
  };
}
