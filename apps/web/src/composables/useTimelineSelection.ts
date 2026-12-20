import { computed, ref, type Ref } from "vue";

export function useTimelineSelection(options: {
  duration: Ref<number>;
  snapTime: (value: number) => number;
  isLocked: Ref<boolean>;
  onSeek: (fraction: number) => void;
}) {
  const { duration, snapTime, isLocked, onSeek } = options;
  const loopEnabled = ref(false);
  const loopStart = ref(0);
  const loopEnd = ref(0);
  const dragSelection = ref<{ start: number; end: number } | null>(null);
  const rulerDragStart = ref<number | null>(null);

  const loopSelection = computed(() => {
    const total = duration.value;
    if (!loopEnabled.value || total <= 0 || loopEnd.value <= loopStart.value) return null;
    return { start: loopStart.value / total, end: loopEnd.value / total };
  });

  const globalSelection = computed(() => {
    if (dragSelection.value) {
      const start = Math.min(dragSelection.value.start, dragSelection.value.end);
      const end = Math.max(dragSelection.value.start, dragSelection.value.end);
      return end > start ? { start, end } : null;
    }
    return loopSelection.value;
  });

  function clearSelection() {
    loopEnabled.value = false;
    loopStart.value = 0;
    loopEnd.value = 0;
    dragSelection.value = null;
  }

  function beginSelection(fraction: number) {
    dragSelection.value = { start: fraction, end: fraction };
  }

  function extendSelection(fraction: number) {
    if (!dragSelection.value) return;
    dragSelection.value = { start: dragSelection.value.start, end: fraction };
  }

  function commitSelection(start: number, end: number) {
    const total = duration.value;
    dragSelection.value = null;
    if (total <= 0) return;
    loopStart.value = snapTime(start * total);
    loopEnd.value = snapTime(end * total);
    loopEnabled.value = loopEnd.value > loopStart.value;
  }

  function rulerFraction(event: PointerEvent): number {
    const element = event.currentTarget as HTMLElement;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  }

  function onRulerDown(event: PointerEvent) {
    rulerDragStart.value = rulerFraction(event);
    beginSelection(rulerDragStart.value);
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function onRulerMove(event: PointerEvent) {
    if (rulerDragStart.value == null) return;
    extendSelection(rulerFraction(event));
  }

  function onRulerUp(event: PointerEvent) {
    if (rulerDragStart.value == null) return;
    const start = rulerDragStart.value;
    const end = rulerFraction(event);
    rulerDragStart.value = null;
    if (Math.abs(end - start) > 0.01) {
      commitSelection(Math.min(start, end), Math.max(start, end));
    } else {
      onSeek(start);
    }
  }

  function toggleLoop() {
    if (isLocked.value) return;
    if (!loopEnabled.value && loopEnd.value <= loopStart.value && duration.value > 0) {
      loopStart.value = 0;
      loopEnd.value = duration.value;
    }
    loopEnabled.value = !loopEnabled.value;
  }

  function clearLoop() {
    loopEnabled.value = false;
    loopStart.value = 0;
    loopEnd.value = 0;
  }

  return {
    loopEnabled,
    loopStart,
    loopEnd,
    dragSelection,
    rulerDragStart,
    loopSelection,
    globalSelection,
    clearSelection,
    beginSelection,
    extendSelection,
    commitSelection,
    onRulerDown,
    onRulerMove,
    onRulerUp,
    toggleLoop,
    clearLoop,
  };
}
