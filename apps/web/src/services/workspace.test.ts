import { describe, expect, it } from "vitest";
import type { ProjectDetails } from "./projects";
import type { SeparationJob } from "./separation";
import { createWorkspaceTracks } from "./workspace";

const project: ProjectDetails = {
  id: "project-1",
  name: "Midnight Session",
  status: "ready",
  durationMs: 180_000,
  sourceFileId: "source-file",
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-12T10:00:00.000Z",
  originalKey: null,
  pitchOffset: 0,
  tracks: [],
};

function separationJob(values: Partial<SeparationJob> = {}): SeparationJob {
  return {
    id: "job-1",
    projectId: project.id,
    type: "separate",
    status: "succeeded",
    model: "2stems",
    errorMessage: null,
    stems: [
      { fileObjectId: "vocals-file", stemKind: "vocals", name: "vocals", sizeBytes: 1000 },
      { fileObjectId: "other-file", stemKind: "other", name: "other", sizeBytes: 1000 },
      { fileObjectId: "old-drums-file", stemKind: "drums", name: "drums", sizeBytes: 1000 },
    ],
    ...values,
  };
}

describe("workspace track selection", () => {
  it("renders the original mix and only the stems produced for the selected model", () => {
    const tracks = createWorkspaceTracks(project, separationJob());

    expect(tracks.map(({ name, fileId }) => [name, fileId])).toEqual([
      ["Original mix", "source-file"],
      ["Vocals", "vocals-file"],
      ["Other", "other-file"],
    ]);
  });

  it("renders all six stems returned by the six-stem Demucs model", () => {
    const stemKinds = ["vocals", "drums", "bass", "guitar", "piano", "other"] as const;
    const tracks = createWorkspaceTracks(
      project,
      separationJob({
        model: "htdemucs_6s",
        stems: stemKinds.map((stemKind) => ({
          fileObjectId: `${stemKind}-file`,
          stemKind,
          name: stemKind,
          sizeBytes: 1000,
        })),
      })
    );

    expect(tracks.map(({ name }) => name)).toEqual([
      "Original mix",
      "Vocals",
      "Drums",
      "Bass",
      "Guitar",
      "Piano",
      "Other",
    ]);
  });

  it("keeps the original mix but does not show stems while a job is still processing", () => {
    const tracks = createWorkspaceTracks(project, separationJob({ status: "running" }));

    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      kind: "source",
      fileId: "source-file",
      mediaState: "loading",
    });
  });

  it("marks a missing source as unavailable without fabricating a media track URL", () => {
    const tracks = createWorkspaceTracks({ ...project, sourceFileId: null }, null);

    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      kind: "source",
      fileId: null,
      mediaUrl: null,
      mediaState: "unavailable",
    });
  });

  it("appends user-recorded tracks from the project even without a separation job", () => {
    const tracks = createWorkspaceTracks(
      {
        ...project,
        tracks: [
          {
            id: "track-1",
            type: "recorded",
            stemKind: null,
            name: "Guitar take",
            displayOrder: 6,
            sourceFileId: "recorded-file",
            startOffsetMs: 4200,
          },
          {
            id: "track-2",
            type: "stem",
            stemKind: "vocals",
            name: "Vocals",
            displayOrder: 1,
            sourceFileId: "vocals-file",
            startOffsetMs: 0,
          },
        ],
      },
      null
    );

    expect(tracks.map(({ id, name, kind }) => [id, name, kind])).toEqual([
      [`source-${project.id}`, "Original mix", "source"],
      ["recorded-track-1", "Guitar take", "recorded"],
    ]);
    expect(tracks[1]).toMatchObject({
      trackId: "track-1",
      fileId: "recorded-file",
      startOffsetMs: 4200,
      mediaState: "loading",
    });
  });
});
