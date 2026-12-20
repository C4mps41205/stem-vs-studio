// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { prefersReducedMotion, staggerStyle } from "./motion";

function stubMatchMedia(matches: boolean | undefined) {
  if (matches === undefined) {
    vi.stubGlobal("matchMedia", undefined);
    return;
  }
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("prefersReducedMotion", () => {
  it("reports the operating system preference when matchMedia is available", () => {
    stubMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);
    stubMatchMedia(false);
    expect(prefersReducedMotion()).toBe(false);
  });

  it("falls back to false when matchMedia is missing", () => {
    stubMatchMedia(undefined);
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe("staggerStyle", () => {
  it("increments the animation delay per item and caps it", () => {
    expect(staggerStyle(0)).toEqual({ animationDelay: "0ms" });
    expect(staggerStyle(3)).toEqual({ animationDelay: "120ms" });
    expect(staggerStyle(100)).toEqual({ animationDelay: "240ms" });
  });

  it("never returns a negative delay", () => {
    expect(staggerStyle(-2)).toEqual({ animationDelay: "0ms" });
  });
});
