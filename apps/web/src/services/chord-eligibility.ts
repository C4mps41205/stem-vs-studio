import type { StemKind } from "./separation-models";
import type { WorkspaceTrack } from "./workspace";

/**
 * Stems that contain enough harmonic material for the chord detector.
 * Vocals, drums and bass are intentionally excluded: bass is better served by
 * tablature, and vocals/drums confuse the triad templates.
 */
export const CHORD_ELIGIBLE_STEMS: readonly StemKind[] = ["guitar", "piano", "other"];

type TrackShape = Pick<WorkspaceTrack, "kind" | "stemKind">;

export function isChordEligibleTrack(track: TrackShape): boolean {
  if (track.kind === "source" || track.kind === "recorded") return true;
  if (track.kind !== "stem" || !track.stemKind) return false;
  return CHORD_ELIGIBLE_STEMS.includes(track.stemKind);
}

/** Short warning for tracks where several instruments share one signal. */
export function chordPrecisionWarning(track: TrackShape): string {
  if (track.kind === "source" || track.stemKind === "other") {
    return "Multiple instruments are mixed in this track; chord accuracy may be lower.";
  }
  return "";
}
