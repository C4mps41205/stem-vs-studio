import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";

const mocks = vi.hoisted(() => ({
  authenticatedRequest: vi.fn(),
}));

vi.mock("./auth", () => ({
  authenticatedRequest: mocks.authenticatedRequest,
}));

import { buildLogQuery, isLogsAccessRestricted, isLogsViewerDisabled, listLogs } from "./logs";

const entry = {
  id: "log-1",
  timestamp: "2026-12-18T10:00:00.000Z",
  level: "warn",
  source: "api",
  message: "GET /api/projects failed with HTTP 429",
  context: { status: 429 },
};

beforeEach(() => {
  mocks.authenticatedRequest.mockReset();
});

describe("logs service", () => {
  it("builds query strings from the supported filters", () => {
    expect(buildLogQuery()).toBe("");
    expect(buildLogQuery({ level: "warn", source: "api", limit: 50 })).toBe(
      "?level=warn&source=api&limit=50"
    );
    expect(buildLogQuery({ since: "2026-12-18T10:00:00.000Z" })).toBe(
      "?since=2026-12-18T10%3A00%3A00.000Z"
    );
  });

  it("requests the filtered log list and parses entries", async () => {
    mocks.authenticatedRequest.mockResolvedValue({ entries: [entry] });
    const signal = new AbortController().signal;

    await expect(listLogs({ level: "warn", source: "api", limit: 20 }, signal)).resolves.toEqual([
      entry,
    ]);
    expect(mocks.authenticatedRequest).toHaveBeenCalledWith(
      "/api/system/logs?level=warn&source=api&limit=20",
      { signal }
    );
  });

  it("rejects an invalid response envelope", async () => {
    mocks.authenticatedRequest.mockResolvedValue({ items: [] });

    await expect(listLogs()).rejects.toMatchObject({
      status: 502,
      code: "invalid_logs_response",
    });
  });

  it("rejects invalid log entries", async () => {
    mocks.authenticatedRequest.mockResolvedValue({
      entries: [{ ...entry, level: "trace" }],
    });

    await expect(listLogs()).rejects.toMatchObject({
      status: 502,
      code: "invalid_logs_response",
    });
  });

  it("recognizes the disabled viewer response", () => {
    expect(isLogsViewerDisabled(new ApiError(404, "not_found", "Logs viewer disabled."))).toBe(
      true
    );
    expect(isLogsViewerDisabled(new ApiError(403, "forbidden", "Forbidden."))).toBe(false);
    expect(isLogsViewerDisabled(new ApiError(500, "internal_error", "Boom."))).toBe(false);
    expect(isLogsViewerDisabled(new Error("offline"))).toBe(false);
  });

  it("recognizes the restricted access response", () => {
    expect(isLogsAccessRestricted(new ApiError(403, "forbidden", "Forbidden."))).toBe(true);
    expect(isLogsAccessRestricted(new ApiError(404, "not_found", "Logs viewer disabled."))).toBe(
      false
    );
    expect(isLogsAccessRestricted(new ApiError(500, "internal_error", "Boom."))).toBe(false);
    expect(isLogsAccessRestricted(new Error("offline"))).toBe(false);
  });
});
