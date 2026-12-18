import type { CSSProperties } from "vue";

/**
 * True when the user asked the operating system to minimize non-essential motion.
 * Falls back to false in environments without matchMedia (SSR, older test runners).
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * Inline style for a staggered list/card entry.
 * The delay is capped so long lists do not keep animating for seconds.
 */
export function staggerStyle(index: number, stepMs = 40, maxDelayMs = 240): CSSProperties {
  const delay = Math.min(Math.max(index, 0) * stepMs, maxDelayMs);
  return { animationDelay: `${delay}ms` };
}
