import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedRequest } from "./auth";
import { ApiError } from "./api";
import {
  createTimelineVersion,
  defaultClickSettings,
  getTimeline,
  listTimelineVersions,
  setCurrentTimelineVersion,
} from "./timeline";

vi.mock("./auth", () => ({ authenticatedRequest: vi.fn() }));

const requestMock = vi.mocked(authenticatedRequest);
const projectId = "project-1";

const versionRecord = {
  id: "version-2",
  projectId,
  versionNumber: 2,
  source: "manual",
  bpmMode: "fixed",
  bpm: 128,
  beatOffsetMs: 0,
  timeSignatureNum: 4,
  timeSignatureDen: 4,
  tempoMap: [{ positionMs: 0, bpm: 128 }],
  clickSettings: { timbre: "wood", subdivision: "2", accent: false, countInBars: 2 },
  createdAt: "2026-12-20T10:00:00.000Z",
};

const markerRecord = {
  id: "marker-1",
  label: "Chorus",
  positionMs: 12_000,
  bar: 5,
  beat: 1,
  color: "#fff",
  sortOrder: 0,
};

const cueRecord = {
  id: "cue-1",
  trackId: "track-1",
  cueAssetId: "asset-1",
  startMs: 12_000,
  gainDb: -2,
};

beforeEach(() => {
  requestMock.mockReset();
});

describe("timeline data layer", () => {
  it("loads and parses the current timeline version", async () => {
    requestMock.mockResolvedValueOnce({
      ...versionRecord,
      markers: [markerRecord],
      guideCues: [cueRecord],
    });

    await expect(getTimeline(projectId)).resolves.toMatchObject({
      id: "version-2",
      bpm: 128,
      markers: [{ label: "Chorus", positionMs: 12_000 }],
      guideCues: [{ trackId: "track-1", gainDb: -2 }],
    });
    expect(requestMock).toHaveBeenCalledWith("/api/projects/project-1/timeline", {
      signal: undefined,
    });
  });

  it("falls back to default click settings for legacy records", async () => {
    requestMock.mockResolvedValueOnce({
      ...versionRecord,
      clickSettings: {},
      markers: [],
      guideCues: [],
    });

    await expect(getTimeline(projectId)).resolves.toMatchObject({
      clickSettings: defaultClickSettings,
    });
  });

  it("rejects malformed timeline responses", async () => {
    requestMock.mockResolvedValueOnce({ id: "version-2", markers: [], guideCues: [] });

    await expect(getTimeline(projectId)).rejects.toMatchObject({
      status: 502,
      code: "invalid_timeline_response",
    } satisfies Partial<ApiError>);
  });

  it("lists version summaries with a bounded limit", async () => {
    requestMock.mockResolvedValueOnce([
      { ...versionRecord, markers: undefined, guideCues: undefined },
    ]);

    const versions = await listTimelineVersions(projectId, 5);

    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      versionNumber: 2,
      tempoMap: [{ positionMs: 0, bpm: 128 }],
    });
    expect(requestMock).toHaveBeenCalledWith("/api/projects/project-1/timeline/versions?limit=5", {
      signal: undefined,
    });
  });

  it("rejects a non-array version list", async () => {
    requestMock.mockResolvedValueOnce({ items: [] });

    await expect(listTimelineVersions(projectId)).rejects.toMatchObject({
      status: 502,
      code: "invalid_timeline_response",
    } satisfies Partial<ApiError>);
  });

  it("creates a version with a POST body", async () => {
    requestMock.mockResolvedValueOnce({ ...versionRecord, markers: [], guideCues: [] });

    await createTimelineVersion(projectId, {
      bpm: 128,
      timeSignatureNum: 4,
      timeSignatureDen: 4,
      markers: [{ label: "Chorus", positionMs: 12_000 }],
    });

    expect(requestMock).toHaveBeenCalledWith("/api/projects/project-1/timeline", {
      method: "POST",
      body: expect.objectContaining({
        bpm: 128,
        markers: [{ label: "Chorus", positionMs: 12_000 }],
      }),
      signal: undefined,
    });
  });

  it("switches the current version with a PUT body", async () => {
    requestMock.mockResolvedValueOnce({ ...versionRecord, markers: [], guideCues: [] });

    await setCurrentTimelineVersion(projectId, "version-2");

    expect(requestMock).toHaveBeenCalledWith("/api/projects/project-1/timeline/current", {
      method: "PUT",
      body: { timelineVersionId: "version-2" },
      signal: undefined,
    });
  });

  it("propagates API errors", async () => {
    requestMock.mockRejectedValueOnce(new ApiError(404, "timeline_not_found", "No timeline yet."));

    await expect(getTimeline(projectId)).rejects.toMatchObject({
      status: 404,
      code: "timeline_not_found",
    });
  });

  it("rejects corrupt click settings instead of silently defaulting them", async () => {
    requestMock.mockResolvedValueOnce({
      ...versionRecord,
      clickSettings: { timbre: "gong", countInBars: 9 },
      markers: [],
      guideCues: [],
    });

    await expect(getTimeline(projectId)).rejects.toMatchObject({
      status: 502,
      code: "invalid_timeline_response",
    } satisfies Partial<ApiError>);
  });

  it("rejects malformed marker and tempo map entries", async () => {
    requestMock.mockResolvedValueOnce({
      ...versionRecord,
      markers: [{ ...markerRecord, positionMs: -1 }],
      guideCues: [],
    });
    await expect(getTimeline(projectId)).rejects.toMatchObject({ status: 502 });

    requestMock.mockResolvedValueOnce({
      ...versionRecord,
      tempoMap: [{ positionMs: 0 }],
      markers: [],
      guideCues: [],
    });
    await expect(getTimeline(projectId)).rejects.toMatchObject({ status: 502 });
  });

  it("rejects a non-ISO createdAt", async () => {
    requestMock.mockResolvedValueOnce({
      ...versionRecord,
      createdAt: "2026",
      markers: [],
      guideCues: [],
    });

    await expect(getTimeline(projectId)).rejects.toMatchObject({ status: 502 });
  });

  it("uses the default limit and forwards the abort signal", async () => {
    requestMock.mockResolvedValueOnce([]);
    const controller = new AbortController();

    await listTimelineVersions(projectId, 20, controller.signal);
    expect(requestMock).toHaveBeenCalledWith("/api/projects/project-1/timeline/versions?limit=20", {
      signal: controller.signal,
    });
  });

  it("encodes the project id in the URL", async () => {
    requestMock.mockResolvedValueOnce({ ...versionRecord, markers: [], guideCues: [] });

    await getTimeline("project/with spaces");

    expect(requestMock).toHaveBeenCalledWith("/api/projects/project%2Fwith%20spaces/timeline", {
      signal: undefined,
    });
  });
});
