import { describe, expect, it, vi } from "vitest";
import { useWorkspaceTimeline } from "./useWorkspaceTimeline";

vi.mock("../services/timeline", () => ({
  defaultClickSettings: { timbre: "click", subdivision: "1", accent: true, countInBars: 1 },
  getTimeline: vi.fn(),
  createTimelineVersion: vi.fn(),
}));

vi.mock("../services/api", () => ({
  errorMessage: (_e: unknown, fallback: string) => fallback,
}));

import { getTimeline, createTimelineVersion } from "../services/timeline";

const baseVersion = {
  id: "v1",
  projectId: "p1",
  versionNumber: 1,
  source: "manual" as const,
  bpmMode: "fixed" as const,
  bpm: 120,
  beatOffsetMs: 0,
  timeSignatureNum: 4,
  timeSignatureDen: 4,
  tempoMap: [],
  clickSettings: {
    timbre: "click" as const,
    subdivision: "1" as const,
    accent: true,
    countInBars: 1,
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  markers: [
    {
      id: "m1",
      label: "Intro",
      positionMs: 1000,
      bar: null,
      beat: null,
      color: null,
      sortOrder: 0,
    },
  ],
  guideCues: [],
};

describe("useWorkspaceTimeline", () => {
  it("loads timeline and applies version", async () => {
    vi.mocked(getTimeline).mockResolvedValue(baseVersion);
    const t = useWorkspaceTimeline({
      projectId: () => "p1",
      durationMs: () => 10000,
      snapTime: (s: number) => s,
    });
    await t.load();
    expect(t.version.value?.id).toBe("v1");
    expect(t.bpm.value).toBe(120);
    expect(t.markers.value).toHaveLength(1);
  });

  it("moves marker with snap and optimistic update then persists new version", async () => {
    vi.mocked(getTimeline).mockResolvedValue(baseVersion);
    vi.mocked(createTimelineVersion).mockResolvedValue({
      ...baseVersion,
      id: "v2",
      versionNumber: 2,
      markers: [{ ...baseVersion.markers[0], positionMs: 2000 }],
    });
    const t = useWorkspaceTimeline({
      projectId: () => "p1",
      durationMs: () => 10000,
      snapTime: (s: number) => Math.round(s * 2) / 2,
    });
    await t.load();
    const p = t.moveMarker("m1", 2100);
    expect(t.markers.value[0].positionMs).toBe(2000);
    await p;
    expect(createTimelineVersion).toHaveBeenCalled();
    expect(t.version.value?.versionNumber).toBe(2);
    expect(t.notice.value).toContain("v2");
  });

  it("rolls back on save error", async () => {
    vi.mocked(getTimeline).mockResolvedValue(baseVersion);
    vi.mocked(createTimelineVersion).mockRejectedValue(new Error("boom"));
    const t = useWorkspaceTimeline({
      projectId: () => "p1",
      durationMs: () => 10000,
      snapTime: (s: number) => s,
    });
    await t.load();
    await t.moveMarker("m1", 3000);
    expect(t.markers.value[0].positionMs).toBe(1000);
    expect(t.error.value).toBeTruthy();
  });
});
