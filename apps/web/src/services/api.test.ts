import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest, setApiFailureListener } from "./api";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  setApiFailureListener(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("API failure observer", () => {
  it("reports network failures with status 0", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const listener = vi.fn();
    setApiFailureListener(listener);

    await expect(apiRequest("/api/projects")).rejects.toMatchObject({
      status: 0,
      code: "network_error",
    });
    expect(listener).toHaveBeenCalledWith({ method: "GET", path: "/api/projects", status: 0 });
  });

  it("reports non-2xx responses with their status", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "forbidden" }, 403)));
    const listener = vi.fn();
    setApiFailureListener(listener);

    await expect(
      apiRequest("/api/system/logs", { method: "POST", body: {} })
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(listener).toHaveBeenCalledWith({
      method: "POST",
      path: "/api/system/logs",
      status: 403,
    });
  });

  it("does not change the request error when the listener throws", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "boom" }, 500)));
    setApiFailureListener(() => {
      throw new Error("listener broke");
    });

    await expect(apiRequest("/api/projects")).rejects.toMatchObject({ status: 500, code: "boom" });
  });
});
