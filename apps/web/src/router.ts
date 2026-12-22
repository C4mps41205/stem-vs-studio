import { createRouter, createWebHashHistory, createWebHistory } from "vue-router";
import { isElectronRuntime } from "./platform/electron";
import { authState, initializeSession } from "./services/auth";
import { routeLoaders } from "./services/route-loaders";

declare module "vue-router" {
  interface RouteMeta {
    guestOnly?: boolean;
    requiresAuth?: boolean;
  }
}

// Desktop builds are served from file://, where the History API has no
// server-backed paths. Hash history keeps deep links working inside Electron.
const history = isElectronRuntime()
  ? createWebHashHistory()
  : createWebHistory(import.meta.env.BASE_URL);

const router = createRouter({
  history,
  routes: [
    {
      path: "/",
      component: routeLoaders.layout,
      meta: { requiresAuth: true },
      children: [
        { path: "", redirect: { name: "library" } },
        { path: "library", name: "library", component: routeLoaders.library },
        { path: "separate", name: "separation", component: routeLoaders.separation },
        { path: "logs", name: "logs", component: routeLoaders.logs },
        { path: "projects/:projectId", name: "project", component: routeLoaders.project },
        { path: "activate", name: "activate", component: routeLoaders.activate },
        { path: "account", name: "account", component: routeLoaders.account },
      ],
    },
    { path: "/login", name: "login", component: routeLoaders.login, meta: { guestOnly: true } },
    {
      path: "/register",
      name: "register",
      component: routeLoaders.register,
      meta: { guestOnly: true },
    },
    { path: "/verify-email", name: "verify-email", component: routeLoaders["verify-email"] },
    {
      path: "/forgot-password",
      name: "forgot-password",
      component: routeLoaders["forgot-password"],
      meta: { guestOnly: true },
    },
    { path: "/reset-password", name: "reset-password", component: routeLoaders["reset-password"] },
    { path: "/:pathMatch(.*)*", redirect: { name: "library" } },
  ],
  scrollBehavior(_to, _from, savedPosition) {
    return savedPosition ?? { top: 0 };
  },
});

router.beforeEach(async (to) => {
  await initializeSession();

  if (to.meta.requiresAuth) {
    if (authState.status === "unavailable") {
      return {
        name: "login",
        query: { redirect: to.fullPath, notice: "session-unavailable" },
      };
    }
    if (!authState.user) {
      return { name: "login", query: { redirect: to.fullPath } };
    }
  }

  if (to.meta.guestOnly && authState.user) {
    return { name: "library" };
  }
});

export default router;
