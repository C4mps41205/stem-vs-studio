import type { ProjectDetails } from "./projects";
import type { SeparationJob, SeparationModel, StemKind } from "./separation";
import type { WaveformPeaks } from "./audio-media";

export type WorkspaceTrack = {
  id: string;
  /** Server track id for user-recorded tracks (null for source/stems/metronome). */
  trackId: string | null;
  /** Playhead position where a recorded take starts. */
  startOffsetMs: number;
  fileId: string | null;
  name: string;
  kind: "source" | "stem" | "metronome" | "recorded";
  stemKind: StemKind | null;
  mediaUrl: string | null;
  mediaState: "loading" | "ready" | "unavailable" | "error";
  mediaError: string | null;
  waveform: WaveformPeaks | null;
  waveformState: "loading" | "ready" | "unavailable" | "error";
  waveformError: string | null;
  downloadError: string | null;
};

const stemOrder: Record<SeparationModel, StemKind[]> = {
  "2stems": ["vocals", "other"],
  "4stems": ["vocals", "drums", "bass", "other"],
  "5stems": ["vocals", "drums", "bass", "piano", "other"],
};

const stemLabels: Record<StemKind, string> = {
  vocals: "Vocals",
  drums: "Drums",
  bass: "Bass",
  piano: "Piano",
  other: "Other",
};

function createTrack(
  values: Pick<WorkspaceTrack, "id" | "fileId" | "name" | "kind" | "stemKind"> &
    Partial<Pick<WorkspaceTrack, "trackId" | "startOffsetMs">>
): WorkspaceTrack {
  return {
    trackId: null,
    startOffsetMs: 0,
    ...values,
    mediaUrl: null,
    mediaState: values.fileId ? "loading" : "unavailable",
    mediaError: values.fileId ? null : "The original audio file is not available.",
    waveform: null,
    waveformState: values.fileId ? "loading" : "unavailable",
    waveformError: values.fileId ? null : "Waveform is unavailable.",
    downloadError: null,
  };
}

export function createRecordedWorkspaceTrack(track: {
  id: string;
  name: string;
  sourceFileId: string | null;
  startOffsetMs: number;
}): WorkspaceTrack {
  return createTrack({
    id: `recorded-${track.id}`,
    trackId: track.id,
    fileId: track.sourceFileId,
    name: track.name,
    kind: "recorded",
    stemKind: null,
    startOffsetMs: track.startOffsetMs,
  });
}

export function createWorkspaceTracks(
  project: ProjectDetails,
  job: SeparationJob | null
): WorkspaceTrack[] {
  const tracks = [
    createTrack({
      id: `source-${project.id}`,
      fileId: project.sourceFileId,
      name: "Original mix",
      kind: "source",
      stemKind: null,
    }),
  ];

  // User-recorded tracks live on the project, independent of the separation job.
  for (const track of project.tracks) {
    if (track.type !== "recorded") continue;
    tracks.push(createRecordedWorkspaceTrack(track));
  }

  if (job?.status !== "succeeded" || !job.model) return tracks;

  const availableKinds = new Set<StemKind>();
  const stems = new Map(job.stems.map((stem) => [stem.stemKind, stem]));
  for (const stemKind of stemOrder[job.model]) {
    const stem = stems.get(stemKind);
    if (!stem || availableKinds.has(stemKind)) continue;
    availableKinds.add(stemKind);
    tracks.push(
      createTrack({
        id: `stem-${stem.fileObjectId}`,
        fileId: stem.fileObjectId,
        name: stemLabels[stemKind],
        kind: "stem",
        stemKind,
      })
    );
  }

  return tracks;
}
