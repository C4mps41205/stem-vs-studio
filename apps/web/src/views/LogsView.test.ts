// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../services/api";
import LogsView from "./LogsView.vue";

const mocks = vi.hoisted(() => ({
  listLogs: vi.fn(),
  isLogsViewerDisabled: vi.fn(
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      (error as { status?: unknown }).status === 404
  ),
  isLogsAccessRestricted: vi.fn(
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      (error as { status?: unknown }).status === 403
  ),
}));

vi.mock("../services/logs", () => ({
  listLogs: mocks.listLogs,
  isLogsViewerDisabled: mocks.isLogsViewerDisabled,
  isLogsAccessRestricted: mocks.isLogsAccessRestricted,
}));

const entries = [
  {
    id: "log-1",
    timestamp: "2026-12-18T10:00:00.000Z",
    level: "error",
    source: "api",
    message: "POST /api/projects failed with HTTP 500",
    context: { method: "POST", status: 500 },
  },
  {
    id: "log-2",
    timestamp: "2026-12-18T10:01:00.000Z",
    level: "info",
    source: "web",
    message: "Session restored",
  },
];

let wrapper: VueWrapper | null = null;

function mountLogs(props: { refreshIntervalMs?: number } = {}) {
  wrapper = mount(LogsView, { props: { refreshIntervalMs: 60_000, ...props } });
  return wrapper;
}

function refreshButton(current: VueWrapper) {
  const button = current
    .findAll("button")
    .find((candidate) => candidate.text().includes("Refresh"));
  if (!button) throw new Error("Refresh button not found");
  return button;
}

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
}

/** Flushes the promise chain of the mocked service without relying on timers. */
async function settle() {
  for (let index = 0; index < 4; index += 1) await Promise.resolve();
}

beforeEach(() => {
  mocks.listLogs.mockReset().mockResolvedValue(entries);
  mocks.isLogsViewerDisabled.mockClear();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  Reflect.deleteProperty(document, "hidden");
});

describe("logs view", () => {
  it("renders entries with level and source badges, timestamps, and expandable context", async () => {
    const current = mountLogs();
    await flushPromises();

    expect(mocks.listLogs).toHaveBeenCalledTimes(1);
    expect(current.text()).toContain("POST /api/projects failed with HTTP 500");
    expect(current.text()).toContain("Session restored");
    expect(current.findAll("time")).toHaveLength(2);
    expect(current.text()).toContain("error");
    expect(current.text()).toContain("API");
    expect(current.get("details pre").text()).toContain('"status": 500');
  });

  it("shows a loading state until the first response arrives", async () => {
    const current = mountLogs();
    expect(current.find('[aria-busy="true"]').exists()).toBe(true);

    await flushPromises();
    expect(current.find('[aria-busy="true"]').exists()).toBe(false);
  });

  it("sends source and level filters to the service and searches loaded entries locally", async () => {
    const current = mountLogs();
    await flushPromises();

    await current.get("#log-source").setValue("web");
    await flushPromises();
    await current.get("#log-level").setValue("error");
    await flushPromises();

    expect(mocks.listLogs).toHaveBeenLastCalledWith(
      { level: "error", source: "web", limit: 200 },
      expect.anything()
    );

    const callsBeforeSearch = mocks.listLogs.mock.calls.length;
    await current.get("#log-search").setValue("session");
    expect(current.text()).toContain("Session restored");
    expect(current.text()).not.toContain("POST /api/projects");
    expect(mocks.listLogs).toHaveBeenCalledTimes(callsBeforeSearch);
  });

  it("refreshes manually", async () => {
    const current = mountLogs();
    await flushPromises();

    await refreshButton(current).trigger("click");
    await flushPromises();

    expect(mocks.listLogs).toHaveBeenCalledTimes(2);
  });

  it("polls while auto-refresh is on, pauses while hidden, and stops on unmount", async () => {
    vi.useFakeTimers();
    const abortSpy = vi.spyOn(AbortController.prototype, "abort");
    try {
      const current = mountLogs({ refreshIntervalMs: 1_000 });
      await settle();
      expect(mocks.listLogs).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(mocks.listLogs).toHaveBeenCalledTimes(2);

      setDocumentHidden(true);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(mocks.listLogs).toHaveBeenCalledTimes(2);

      setDocumentHidden(false);
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(mocks.listLogs).toHaveBeenCalledTimes(3);

      await current.get('input[type="checkbox"]').setValue(false);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(mocks.listLogs).toHaveBeenCalledTimes(3);

      await current.get('input[type="checkbox"]').setValue(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(mocks.listLogs).toHaveBeenCalledTimes(4);

      abortSpy.mockClear();
      current.unmount();
      wrapper = null;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(mocks.listLogs).toHaveBeenCalledTimes(4);
      expect(abortSpy).toHaveBeenCalledTimes(1);
    } finally {
      wrapper?.unmount();
      wrapper = null;
      abortSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("explains when the logs viewer is disabled", async () => {
    mocks.listLogs.mockRejectedValueOnce(new ApiError(404, "not_found", "Logs viewer disabled."));
    const current = mountLogs();
    await flushPromises();

    expect(current.text()).toContain("Logs viewer disabled");
    expect(current.text()).toContain("turned off in this environment");
  });

  it("explains when logs access is restricted to authorized accounts", async () => {
    mocks.listLogs.mockRejectedValueOnce(new ApiError(403, "forbidden", "Forbidden."));
    const current = mountLogs();
    await flushPromises();

    expect(current.text()).toContain("Logs are restricted to authorized accounts");
    expect(current.text()).toContain("not on the allowlist");
    expect(current.find('[role="alert"]').exists()).toBe(false);
    expect(current.text()).not.toContain("Forbidden.");
  });

  it("shows a retryable error state for other failures", async () => {
    mocks.listLogs.mockRejectedValueOnce(new Error("Network down")).mockResolvedValueOnce(entries);
    const current = mountLogs();
    await flushPromises();

    expect(current.get('[role="alert"]').text()).toContain("Network down");
    await current
      .findAll("button")
      .find((button) => button.text().includes("Try again"))
      ?.trigger("click");
    await flushPromises();

    expect(current.text()).toContain("Session restored");
  });

  it("shows an empty state when the API has no entries", async () => {
    mocks.listLogs.mockResolvedValueOnce([]);
    const current = mountLogs();
    await flushPromises();

    expect(current.text()).toContain("No logs yet");
  });
});
