import { computed, ref, type Ref } from "vue";
import type { useRoute } from "vue-router";
import { errorMessage } from "../services/api";
import type { createSynchronizedPlayback } from "../services/audio-playback";
import {
  countIn,
  createRecorder,
  listInputDevices,
  requestMicrophone,
  type InputDevice,
} from "../services/recording";
import { createRecordingSession, type RecordingState } from "../services/recording-session";
import {
  deleteRecordedTrack,
  saveRecording,
  updateRecordedTrack,
} from "../services/recorded-tracks";
import { compensateAudibleTime } from "../services/pitch-shift";
import { createRecordedWorkspaceTrack, type WorkspaceTrack } from "../services/workspace";

type Playback = ReturnType<typeof createSynchronizedPlayback>;
type Route = ReturnType<typeof useRoute>;

export function useWorkspaceRecording(options: {
  route: Route;
  playback: Playback;
  workspaceTracks: Ref<WorkspaceTrack[]>;
  loadTrackMedia: (track: WorkspaceTrack, signal: AbortSignal, version: number) => Promise<void>;
  requestVersion: () => number;
  startPlayback: () => Promise<void>;
  pausePlayback: () => void;
  pitchLatency: Ref<number>;
  effectiveBpm: Ref<number>;
  beatsPerBar: Ref<number>;
  releaseObjectUrl: (trackId: string) => void;
}) {
  const {
    route,
    playback,
    workspaceTracks,
    loadTrackMedia,
    requestVersion,
    startPlayback,
    pausePlayback,
    pitchLatency,
    effectiveBpm,
    beatsPerBar,
    releaseObjectUrl,
  } = options;
  const recordingState = ref<RecordingState>({ phase: "idle" });
  // While the mic captures, moving the playhead would silently invalidate the take offset.
  const recordingLocked = computed(() => recordingState.value.phase === "recording");
  const inputDevices = ref<InputDevice[]>([]);
  const selectedDeviceId = ref("");
  const recordingNotice = ref("");
  let previousRecordingPhase: RecordingState["phase"] = "idle";

  async function loadInputDevices() {
    try {
      inputDevices.value = await listInputDevices();
    } catch {
      inputDevices.value = [];
    }
  }

  const recordingSession = createRecordingSession({
    requestMicrophone,
    countIn,
    createRecorder,
    saveTake: async (take) => {
      const projectId = route.params.projectId;
      if (typeof projectId !== "string") throw new Error("Project is not available.");
      const saved = await saveRecording(projectId, {
        blob: take.blob,
        startOffsetMs: take.startOffsetMs,
      });
      const workspaceTrack = createRecordedWorkspaceTrack(saved);
      workspaceTracks.value = [...workspaceTracks.value, workspaceTrack];
      // Read the reactive proxy back: mutating the raw object would not re-render.
      const added = workspaceTracks.value[workspaceTracks.value.length - 1];
      playback.addTrack(added.id);
      void loadTrackMedia(added, new AbortController().signal, requestVersion());
      return saved;
    },
    playStems: async () => {
      if (!playback.isPlaying.value) await startPlayback();
    },
    pauseStems: pausePlayback,
    currentPlayheadMs: () => compensateAudibleTime(playback.clockTime(), pitchLatency.value) * 1000,
    getBpm: () => effectiveBpm.value,
    beatsPerBar: () => beatsPerBar.value,
    onStateChange: (state) => {
      recordingState.value = state;
      // Levels re-emit `recording` continuously; only refresh devices on entry.
      if (state.phase === "recording" && previousRecordingPhase !== "recording") {
        void loadInputDevices();
      }
      previousRecordingPhase = state.phase;
    },
  });

  void loadInputDevices();

  function startRecording() {
    recordingNotice.value = "";
    void recordingSession.start(selectedDeviceId.value || undefined);
  }

  function stopRecording() {
    void recordingSession.stop();
  }

  function cancelRecording() {
    recordingSession.cancel();
  }

  async function renameRecordedTrack(track: WorkspaceTrack, name: string) {
    if (!track.trackId) return;
    try {
      const updated = await updateRecordedTrack(track.trackId, { name });
      track.name = updated.name;
    } catch (caught) {
      recordingNotice.value = errorMessage(caught, "The take could not be renamed.");
    }
  }

  async function removeRecordedTrack(track: WorkspaceTrack) {
    if (!track.trackId) return;
    if (!window.confirm(`Delete the take "${track.name}"? This cannot be undone.`)) return;
    try {
      await deleteRecordedTrack(track.trackId);
      playback.removeTrack(track.id);
      releaseObjectUrl(track.id);
      workspaceTracks.value = workspaceTracks.value.filter(
        (candidate) => candidate.id !== track.id
      );
    } catch (caught) {
      recordingNotice.value = errorMessage(caught, "The take could not be deleted.");
    }
  }

  function disposeRecording() {
    recordingSession.cancel();
  }

  return {
    recordingState,
    recordingLocked,
    inputDevices,
    selectedDeviceId,
    recordingNotice,
    startRecording,
    stopRecording,
    cancelRecording,
    renameRecordedTrack,
    removeRecordedTrack,
    disposeRecording,
  };
}
