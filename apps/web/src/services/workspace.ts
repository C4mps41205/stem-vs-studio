import type { ProjectDetails } from "./projects";
import type { SeparationJob, SeparationModel, StemKind } from "./separation";
import type { WaveformPeaks } from "./audio-media";

export type WorkspaceTrack = {
  id: string;
  fileId: string | null;
  name: string;
  kind: "source" | "stem" | "metronome";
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
  "5stems": ["vocals", "drums", "bass", "piano", "other"]
};

const stemLabels: Record<StemKind, string> = {
  vocals: "Vocals",
  drums: "Drums",
  bass: "Bass",
  piano: "Piano",
  other: "Other"
};

function createTrack(
  values: Pick<WorkspaceTrack, "id" | "fileId" | "name" | "kind" | "stemKind">
): WorkspaceTrack {
  return {
    ...values,
    mediaUrl: null,
    mediaState: values.fileId ? "loading" : "unavailable",
    mediaError: values.fileId ? null : "The original audio file is not available.",
    waveform: null,
    waveformState: values.fileId ? "loading" : "unavailable",
    waveformError: values.fileId ? null : "Waveform is unavailable.",
    downloadError: null
  };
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
      stemKind: null
    })
  ];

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
        stemKind
      })
    );
  }

  return tracks;
}
