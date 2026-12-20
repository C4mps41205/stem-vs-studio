import { ref } from "vue";
import {
  createTimelineVersion,
  getTimeline,
  type ClickSettings,
  type GuideCue,
  type TimelineMarker,
  type TimelineVersion,
  type TimelineVersionInput,
  defaultClickSettings,
} from "../services/timeline";
import { errorMessage } from "../services/api";

export function useWorkspaceTimeline(opts: {
  projectId: () => string | null;
  durationMs: () => number;
  snapTime: (seconds: number) => number;
}) {
  const version = ref<TimelineVersion | null>(null);
  const loading = ref(false);
  const saving = ref(false);
  const error = ref("");
  const notice = ref("");

  const bpm = ref(120);
  const timeSignature = ref("4/4");
  const clickSettings = ref<ClickSettings>({ ...defaultClickSettings });
  const markers = ref<TimelineMarker[]>([]);
  const guideCues = ref<GuideCue[]>([]);

  function apply(v: TimelineVersion) {
    version.value = v;
    bpm.value = v.bpm ?? 120;
    timeSignature.value = `${v.timeSignatureNum}/${v.timeSignatureDen}`;
    clickSettings.value = { ...v.clickSettings };
    markers.value = [...v.markers].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.positionMs - b.positionMs
    );
    guideCues.value = [...v.guideCues].sort((a, b) => a.startMs - b.startMs);
  }

  async function load(signal?: AbortSignal) {
    const projectId = opts.projectId();
    if (!projectId) return;
    loading.value = true;
    error.value = "";
    try {
      apply(await getTimeline(projectId, signal));
    } catch (caught) {
      error.value = errorMessage(caught, "Unable to load the timeline.");
    } finally {
      loading.value = false;
    }
  }

  function buildInput(overrides: Partial<TimelineVersionInput> = {}): TimelineVersionInput {
    const [numRaw, denRaw] = timeSignature.value.split("/");
    const timeSignatureNum = Math.max(1, Math.min(16, Number(numRaw) || 4));
    const timeSignatureDen = Math.max(1, Math.min(16, Number(denRaw) || 4));
    return {
      source: "manual",
      bpmMode: "fixed",
      bpm: Math.max(40, Math.min(240, Number(bpm.value) || 120)),
      beatOffsetMs: version.value?.beatOffsetMs ?? 0,
      timeSignatureNum,
      timeSignatureDen,
      tempoMap: [],
      clickSettings: { ...clickSettings.value },
      markers: markers.value.map((m, index) => ({
        label: m.label,
        positionMs: m.positionMs,
        bar: m.bar,
        beat: m.beat,
        color: m.color,
        sortOrder: index,
      })),
      guideCues: guideCues.value.map((c) => ({
        trackId: c.trackId,
        cueAssetId: c.cueAssetId,
        startMs: c.startMs,
        gainDb: c.gainDb,
      })),
      ...overrides,
    };
  }

  async function persist(
    input: TimelineVersionInput,
    optimistic?: () => void,
    rollback?: () => void
  ) {
    const projectId = opts.projectId();
    if (!projectId) return null;
    saving.value = true;
    notice.value = "";
    error.value = "";
    optimistic?.();
    try {
      const next = await createTimelineVersion(projectId, input);
      apply(next);
      notice.value = `Timeline saved (v${next.versionNumber}).`;
      return next;
    } catch (caught) {
      rollback?.();
      error.value = errorMessage(caught, "Unable to save the timeline.");
      return null;
    } finally {
      saving.value = false;
    }
  }

  async function saveSettings() {
    return persist(buildInput());
  }

  async function moveMarker(markerId: string, positionMs: number) {
    const maxMs = Math.max(0, opts.durationMs());
    const clamped = Math.max(0, Math.min(maxMs, positionMs));
    const snappedMs = Math.round(opts.snapTime(clamped / 1000) * 1000);
    const before = markers.value.map((m) => ({ ...m }));
    const after = markers.value.map((m) =>
      m.id === markerId ? { ...m, positionMs: snappedMs } : m
    );
    return persist(
      buildInput({
        markers: after.map((m, index) => ({
          label: m.label,
          positionMs: m.positionMs,
          bar: m.bar,
          beat: m.beat,
          color: m.color,
          sortOrder: index,
        })),
      }),
      () => {
        markers.value = after;
      },
      () => {
        markers.value = before;
      }
    );
  }

  async function addMarkerAt(positionMs: number) {
    const maxMs = Math.max(0, opts.durationMs());
    const snappedMs = Math.round(
      opts.snapTime(Math.max(0, Math.min(maxMs, positionMs)) / 1000) * 1000
    );
    const before = markers.value.map((m) => ({ ...m }));
    const nextMarker: TimelineMarker = {
      id: `optimistic-${Date.now()}`,
      label: `Marker ${markers.value.length + 1}`,
      positionMs: snappedMs,
      bar: null,
      beat: null,
      color: null,
      sortOrder: markers.value.length,
    };
    const after = [...markers.value, nextMarker];
    return persist(
      buildInput({
        markers: after.map((m, index) => ({
          label: m.label,
          positionMs: m.positionMs,
          bar: m.bar,
          beat: m.beat,
          color: m.color,
          sortOrder: index,
        })),
      }),
      () => {
        markers.value = after;
      },
      () => {
        markers.value = before;
      }
    );
  }

  async function moveGuideCue(cueId: string, startMs: number) {
    const maxMs = Math.max(0, opts.durationMs());
    const snappedMs = Math.round(
      opts.snapTime(Math.max(0, Math.min(maxMs, startMs)) / 1000) * 1000
    );
    const before = guideCues.value.map((c) => ({ ...c }));
    const after = guideCues.value.map((c) => (c.id === cueId ? { ...c, startMs: snappedMs } : c));
    return persist(
      buildInput({
        guideCues: after.map((c) => ({
          trackId: c.trackId,
          cueAssetId: c.cueAssetId,
          startMs: c.startMs,
          gainDb: c.gainDb,
        })),
      }),
      () => {
        guideCues.value = after;
      },
      () => {
        guideCues.value = before;
      }
    );
  }

  return {
    version,
    loading,
    saving,
    error,
    notice,
    bpm,
    timeSignature,
    clickSettings,
    markers,
    guideCues,
    load,
    saveSettings,
    moveMarker,
    addMarkerAt,
    moveGuideCue,
    apply,
  };
}
