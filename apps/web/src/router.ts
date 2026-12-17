import { createRouter, createWebHistory } from "vue-router";
import { authState, initializeSession } from "./services/auth";
import ForgotPasswordView from "./views/ForgotPasswordView.vue";
import LibraryView from "./views/LibraryView.vue";
import LoginView from "./views/LoginView.vue";
import ProjectWorkspaceView from "./views/ProjectWorkspaceView.vue";
import RegisterView from "./views/RegisterView.vue";
import ResetPasswordView from "./views/ResetPasswordView.vue";
import SeparationPlaceholderView from "./views/SeparationPlaceholderView.vue";
import VerifyEmailView from "./views/VerifyEmailView.vue";

declare module "vue-router" {
  interface RouteMeta {
    guestOnly?: boolean;
    requiresAuth?: boolean;
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: "/", redirect: { name: "library" } },
    { path: "/login", name: "login", component: LoginView, meta: { guestOnly: true } },
    { path: "/register", name: "register", component: RegisterView, meta: { guestOnly: true } },
    { path: "/verify-email", name: "verify-email", component: VerifyEmailView },
    { path: "/forgot-password", name: "forgot-password", component: ForgotPasswordView, meta: { guestOnly: true } },
    { path: "/reset-password", name: "reset-password", component: ResetPasswordView },
    { path: "/separate", name: "separation", component: SeparationPlaceholderView, meta: { requiresAuth: true } },
    { path: "/library", name: "library", component: LibraryView, meta: { requiresAuth: true } },
    { path: "/projects/:projectId", name: "project", component: ProjectWorkspaceView, meta: { requiresAuth: true } },
    { path: "/:pathMatch(.*)*", redirect: { name: "library" } }
  ]
});

router.beforeEach(async (to) => {
  await initializeSession();

  if (to.meta.requiresAuth) {
    if (authState.status === "unavailable") {
      return {
        name: "login",
        query: { redirect: to.fullPath, notice: "session-unavailable" }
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
