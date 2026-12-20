<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useRoute } from "vue-router";
import AppShell from "../components/shell/AppShell.vue";
import { prefersReducedMotion } from "../services/motion";
import {
  isKeepAliveRoute,
  isPopNavigation,
  KEEP_ALIVE_VIEWS,
  resolveScrollTarget,
  routeTransitionName,
  type ScrollTarget,
} from "../services/navigation";

const route = useRoute();
const shellHost = ref<HTMLElement | null>(null);
const scrollPositions = new Map<string, number>();
let pendingScroll: { path: string; target: ScrollTarget } | null = null;
let lastRouteName: unknown = route.name;

const activeNav = computed(() => {
  if (route.name === "separation") return "separation";
  if (route.name === "logs") return "logs";
  if (route.name === "project") return "project";
  return "library";
});

// The workspace is a dense screen: collapse the sidebar there, expand elsewhere.
const collapseSidebar = computed(() => route.name === "project");

function mainElement(): HTMLElement | null {
  return shellHost.value?.querySelector<HTMLElement>("main") ?? null;
}

function rememberScroll(path: string, top: number) {
  scrollPositions.delete(path);
  scrollPositions.set(path, top);
  while (scrollPositions.size > 10) {
    const oldest = scrollPositions.keys().next().value;
    if (oldest === undefined) return;
    scrollPositions.delete(oldest);
  }
}

function historyState(): unknown {
  return typeof window === "undefined" ? null : window.history.state;
}

function applyPendingScroll() {
  const pending = pendingScroll;
  pendingScroll = null;
  if (!pending || pending.path !== route.fullPath) return;

  const main = mainElement();
  if (!main) return;

  if (pending.target.kind === "hash") {
    const id = decodeURIComponent(pending.target.hash.replace(/^#/, ""));
    if (id) {
      document
        .getElementById(id)
        ?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
    return;
  }

  main.scrollTo({
    top: pending.target.kind === "restore" ? pending.target.top : 0,
    behavior: "auto",
  });
}

watch(
  () => route.fullPath,
  async (toPath, fromPath) => {
    const main = mainElement();
    const fromName = lastRouteName;
    lastRouteName = route.name;

    if (main && fromPath && isKeepAliveRoute(fromName)) {
      rememberScroll(fromPath, main.scrollTop);
    }
    if (!fromPath) return;

    const nameChanged = fromName !== route.name;
    pendingScroll = {
      path: toPath,
      target: resolveScrollTarget({
        hash: route.hash,
        isPop: isPopNavigation(historyState(), fromPath),
        isCachedRoute: isKeepAliveRoute(route.name),
        savedPosition: scrollPositions.get(toPath),
      }),
    };

    if (!nameChanged) {
      // Hash/query change inside the same view: the content is already there.
      applyPendingScroll();
      return;
    }

    // Focus the persistent main region so keyboard/screen-reader users land on
    // the new screen; the scroll target is applied after the enter transition.
    await nextTick();
    mainElement()?.focus({ preventScroll: true });
  }
);
</script>

<template>
  <div ref="shellHost" class="contents">
    <AppShell :active="activeNav" :collapsed-by-default="collapseSidebar">
      <RouterView v-slot="{ Component, route: viewRoute }">
        <Transition
          :name="routeTransitionName(viewRoute.name)"
          mode="out-in"
          @after-enter="applyPendingScroll"
        >
          <KeepAlive :include="KEEP_ALIVE_VIEWS">
            <component
              :is="Component"
              :key="
                viewRoute.name === 'project'
                  ? String(viewRoute.params.projectId)
                  : String(viewRoute.name)
              "
            />
          </KeepAlive>
        </Transition>
      </RouterView>
    </AppShell>
  </div>
</template>
