/**
 * Views that survive route changes. The workspace is intentionally excluded:
 * it owns audio elements, object URLs, animation frames, observers and the
 * metronome, so caching it would keep playback resources alive in the
 * background and risk duplicated observers on re-activation.
 */
export const KEEP_ALIVE_VIEWS: string[] = ["LibraryView", "SeparationView"];

export type RouteTransitionName = "page" | "workspace" | "auth";

/**
 * The workspace is a heavy screen (audio, canvas, timeline), so it only gets a
 * short opacity fade. Library/separation get the full page transition and the
 * auth screens get a lighter variant of it.
 */
export function routeTransitionName(routeName: unknown): RouteTransitionName {
  if (routeName === "project") return "workspace";
  if (routeName === "library" || routeName === "separation" || routeName === "logs") return "page";
  return "auth";
}

export function isKeepAliveRoute(routeName: unknown): boolean {
  return routeName === "library" || routeName === "separation";
}

/**
 * Detects a browser back/forward navigation from vue-router's history state.
 * On a pop the destination entry points at the previous route through either
 * `back` (going forward) or `forward` (going back).
 */
export function isPopNavigation(historyState: unknown, fromFullPath: string | undefined): boolean {
  if (!fromFullPath || typeof historyState !== "object" || historyState === null) return false;
  const state = historyState as { back?: unknown; forward?: unknown };
  return state.back === fromFullPath || state.forward === fromFullPath;
}

export type ScrollTarget =
  { kind: "hash"; hash: string } | { kind: "restore"; top: number } | { kind: "top" };

/**
 * Decides what the main scroll container should do after a route change:
 * - hash links scroll to the anchor,
 * - back/forward navigation restores the cached view position,
 * - anything else starts at the top.
 */
export function resolveScrollTarget(options: {
  hash: string;
  isPop: boolean;
  isCachedRoute: boolean;
  savedPosition?: number;
}): ScrollTarget {
  if (options.hash) return { kind: "hash", hash: options.hash };
  if (options.isPop && options.isCachedRoute && options.savedPosition !== undefined) {
    return { kind: "restore", top: options.savedPosition };
  }
  return { kind: "top" };
}
