/**
 * Lazy view loaders shared by the router and the navigation prefetcher.
 * Keeping them in one place means a hover/focus prefetch warms exactly the
 * chunk the router will request next.
 */
export const routeLoaders = {
  login: () => import("../views/LoginView.vue"),
  register: () => import("../views/RegisterView.vue"),
  "verify-email": () => import("../views/VerifyEmailView.vue"),
  "forgot-password": () => import("../views/ForgotPasswordView.vue"),
  "reset-password": () => import("../views/ResetPasswordView.vue"),
  library: () => import("../views/LibraryView.vue"),
  separation: () => import("../views/SeparationView.vue"),
  logs: () => import("../views/LogsView.vue"),
  project: () => import("../views/ProjectWorkspaceView.vue"),
  activate: () => import("../views/ActivateDeviceView.vue"),
  account: () => import("../views/AccountView.vue"),
  layout: () => import("../layouts/AppLayout.vue"),
} as const;

export type RouteLoaderKey = keyof typeof routeLoaders;

export type Prefetch = (name: string) => Promise<unknown> | undefined;

export function createPrefetcher(loaders: Record<string, () => Promise<unknown>>): Prefetch {
  const pending = new Map<string, Promise<unknown>>();

  return function prefetch(name: string): Promise<unknown> | undefined {
    if (!Object.prototype.hasOwnProperty.call(loaders, name)) return undefined;
    const existing = pending.get(name);
    if (existing) return existing;
    // A failed chunk request must never surface as an unhandled rejection;
    // the router will retry the import when the route is actually visited.
    const request = loaders[name]().catch(() => undefined);
    pending.set(name, request);
    return request;
  };
}

/** Warm the chunk for a route on nav hover/focus without changing any data flow. */
export const prefetchRoute: Prefetch = createPrefetcher(routeLoaders);
