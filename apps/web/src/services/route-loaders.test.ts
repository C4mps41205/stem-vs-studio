import { describe, expect, it, vi } from "vitest";
import { createPrefetcher } from "./route-loaders";

describe("route prefetcher", () => {
  it("ignores routes that have no loader", () => {
    const loader = vi.fn(() => Promise.resolve("chunk"));
    const prefetch = createPrefetcher({ library: loader });

    expect(prefetch("missing")).toBeUndefined();
    expect(loader).not.toHaveBeenCalled();
  });

  it("loads each chunk once and shares the pending request", async () => {
    const loader = vi.fn(() => Promise.resolve("chunk"));
    const prefetch = createPrefetcher({ library: loader });

    const first = prefetch("library");
    const second = prefetch("library");

    expect(loader).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    await expect(first).resolves.toBe("chunk");
  });

  it("never surfaces a failed chunk request", async () => {
    const prefetch = createPrefetcher({ project: () => Promise.reject(new Error("offline")) });

    await expect(prefetch("project")).resolves.toBeUndefined();
  });
});
