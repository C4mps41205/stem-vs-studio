import { ref, type Ref } from "vue";
import { errorMessage } from "../services/api";
import { updatePlaybackPreferences } from "../services/projects";

type PreferencesSnapshot = { originalKey: string | null; pitchOffset: number };

export function usePlaybackPreferences(options: {
  projectId: () => string | null;
  originalKey: Ref<string | null>;
  pitchOffset: Ref<number>;
}) {
  const { projectId, originalKey, pitchOffset } = options;
  const playbackSaveNotice = ref("");
  let persistenceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSavedPreferences: PreferencesSnapshot = { originalKey: null, pitchOffset: 0 };

  function setLastSaved(snapshot: PreferencesSnapshot) {
    lastSavedPreferences = snapshot;
  }

  function clearPendingPersistence() {
    if (persistenceTimer != null) {
      clearTimeout(persistenceTimer);
      persistenceTimer = null;
    }
  }

  async function savePlaybackPreferences() {
    const currentProjectId = projectId();
    if (!currentProjectId) return;
    const snapshot = { originalKey: originalKey.value, pitchOffset: pitchOffset.value };
    if (
      snapshot.originalKey === lastSavedPreferences.originalKey &&
      snapshot.pitchOffset === lastSavedPreferences.pitchOffset
    ) {
      return;
    }

    try {
      const saved = await updatePlaybackPreferences(currentProjectId, {
        originalKey: snapshot.originalKey,
        pitchOffset: snapshot.pitchOffset,
      });
      lastSavedPreferences = saved;
      playbackSaveNotice.value = "";
      // The user changed the values while the request was in flight: persist again.
      if (originalKey.value !== saved.originalKey || pitchOffset.value !== saved.pitchOffset) {
        schedulePlaybackPreferencesSave();
      }
    } catch (caught) {
      playbackSaveNotice.value = `Playback preferences could not be saved: ${errorMessage(
        caught,
        "the API is unavailable."
      )}`;
    }
  }

  function schedulePlaybackPreferencesSave() {
    if (!projectId()) return;
    if (
      originalKey.value === lastSavedPreferences.originalKey &&
      pitchOffset.value === lastSavedPreferences.pitchOffset
    ) {
      return;
    }
    clearPendingPersistence();
    persistenceTimer = setTimeout(() => {
      persistenceTimer = null;
      void savePlaybackPreferences();
    }, 600);
  }

  return {
    playbackSaveNotice,
    setLastSaved,
    clearPendingPersistence,
    savePlaybackPreferences,
    schedulePlaybackPreferencesSave,
  };
}
