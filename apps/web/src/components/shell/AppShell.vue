<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { authState, logout } from "../../services/auth";
import { prefetchRoute } from "../../services/route-loaders";

export type ShellNavKey = "library" | "separation" | "project";

type NavItem = {
  key: string;
  label: string;
  icon: string;
  to: { name: string; hash?: string };
};

type NavGroup = {
  id: string;
  label: string;
  items: NavItem[];
};

const props = withDefaults(defineProps<{ active?: ShellNavKey; collapsedByDefault?: boolean }>(), {
  active: "library",
  collapsedByDefault: false
});

const router = useRouter();
const collapsed = ref(props.collapsedByDefault);
const signingOut = ref(false);

// The shell now survives route changes, so follow the active view's preference
// (the workspace wants a collapsed sidebar, library/separation an expanded one).
watch(
  () => props.collapsedByDefault,
  (value) => {
    collapsed.value = value;
  }
);

const userEmail = computed(() => authState.user?.email ?? "Signed in");
const initials = computed(() => {
  const email = authState.user?.email;
  return email ? email.slice(0, 2).toUpperCase() : "SV";
});

const icons: Record<string, string> = {
  library: "fa-book-open",
  separation: "fa-scissors",
  projects: "fa-list",
  recent: "fa-clock-rotate-left"
};

const navGroups: NavGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      { key: "library", label: "Library", icon: "library", to: { name: "library" } },
      { key: "separation", label: "Separate stems", icon: "separation", to: { name: "separation" } }
    ]
  },
  {
    id: "projects",
    label: "Projects",
    items: [
      { key: "projects", label: "All projects", icon: "projects", to: { name: "library", hash: "#all-projects" } },
      { key: "recent", label: "Recent projects", icon: "recent", to: { name: "library", hash: "#recent" } }
    ]
  }
];

function isActive(item: NavItem): boolean {
  if (item.key === "projects") return props.active === "project";
  if (item.key === "recent") return false;
  return item.key === props.active;
}

async function signOut() {
  if (signingOut.value) return;
  signingOut.value = true;
  try {
    await logout();
    await router.replace({ name: "login" });
  } catch {
    await router.replace({ name: "login", query: { notice: "logout-failed" } });
  } finally {
    signingOut.value = false;
  }
}
</script>

<template>
  <div class="flex h-dvh overflow-hidden bg-canvas text-primary">
    <aside
      class="flex h-full shrink-0 flex-col border-r border-line bg-panel/70 px-2 py-4 transition-[width] md:px-3 md:py-6"
      :class="collapsed ? 'w-16 md:w-20' : 'w-16 md:w-64'"
    >
      <div class="flex items-center justify-between gap-2 px-1">
        <RouterLink
          aria-label="Stem VS Studio home"
          class="flex min-w-0 items-center gap-3 rounded-lg text-primary no-underline"
          :to="{ name: 'library' }"
          @focus="prefetchRoute('library')"
          @mouseenter="prefetchRoute('library')"
        >
          <span aria-hidden="true" class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent font-bold text-canvas">
            SV
          </span>
          <span v-if="!collapsed" class="hidden truncate font-semibold tracking-tight md:inline">Stem VS Studio</span>
        </RouterLink>
        <button
          aria-controls="primary-navigation"
          :aria-expanded="!collapsed"
          :aria-label="collapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          class="hidden size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-panel-raised hover:text-primary md:flex"
          type="button"
          @click="collapsed = !collapsed"
        >
          <i
            aria-hidden="true"
            class="fa-solid fa-chevron-left text-base transition-transform"
            :class="collapsed ? 'rotate-180' : ''"
          />
        </button>
      </div>

      <nav id="primary-navigation" aria-label="Primary navigation" class="mt-8 flex-1 space-y-6 overflow-y-auto">
        <div v-for="group in navGroups" :key="group.id">
          <p v-if="!collapsed" class="hidden px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted md:block">
            {{ group.label }}
          </p>
          <ul class="mt-2 space-y-1">
            <li v-for="item in group.items" :key="item.key">
              <RouterLink
                :aria-current="isActive(item) ? 'page' : undefined"
                :aria-label="collapsed ? item.label : undefined"
                class="relative flex min-h-11 items-center justify-center gap-3 rounded-lg px-3 text-sm font-medium no-underline transition-colors md:justify-start"
                :class="isActive(item) ? 'bg-panel-raised text-primary' : 'text-muted hover:bg-panel-raised hover:text-primary'"
                :title="collapsed ? item.label : undefined"
                :to="item.to"
                @focus="prefetchRoute(item.to.name)"
                @mouseenter="prefetchRoute(item.to.name)"
              >
                <span
                  aria-hidden="true"
                  class="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full bg-accent transition-[opacity,transform] duration-200 ease-out"
                  :class="isActive(item) ? 'scale-y-100 opacity-100' : 'scale-y-50 opacity-0'"
                />
                <i
                  aria-hidden="true"
                  class="fa-solid text-base shrink-0"
                  :class="[icons[item.icon], isActive(item) ? 'text-accent' : '']"
                />
                <span v-if="!collapsed" class="hidden truncate md:inline">{{ item.label }}</span>
              </RouterLink>
            </li>
          </ul>
        </div>
      </nav>

      <div class="mt-4 space-y-3">
        <div v-if="!collapsed" class="hidden space-y-1 md:block">
          <RouterLink
            class="block rounded-md px-3 py-1.5 text-xs text-muted no-underline hover:bg-panel-raised hover:text-primary"
            :to="{ name: 'library', hash: '#all-projects' }"
            @focus="prefetchRoute('library')"
            @mouseenter="prefetchRoute('library')"
          >
            All projects
          </RouterLink>
          <RouterLink
            class="block rounded-md px-3 py-1.5 text-xs text-muted no-underline hover:bg-panel-raised hover:text-primary"
            :to="{ name: 'separation' }"
            @focus="prefetchRoute('separation')"
            @mouseenter="prefetchRoute('separation')"
          >
            Upload audio
          </RouterLink>
        </div>

        <div class="border-t border-line pt-3">
          <details class="group relative">
            <summary
              class="flex cursor-pointer list-none items-center gap-3 rounded-lg px-1 py-1 [&::-webkit-details-marker]:hidden"
              :aria-label="`Account menu for ${userEmail}`"
            >
              <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-full bg-panel-raised text-xs font-semibold text-accent">
                {{ initials }}
              </span>
              <span v-if="!collapsed" class="hidden min-w-0 flex-1 md:block">
                <span class="block truncate text-sm font-medium text-primary">{{ userEmail }}</span>
                <span class="block text-[11px] uppercase tracking-wider text-muted">Account</span>
              </span>
              <i
                v-if="!collapsed"
                aria-hidden="true"
                class="fa-solid fa-chevron-down hidden text-base shrink-0 text-muted transition-transform group-open:rotate-180 md:block"
              />
            </summary>
            <div
              class="menu-panel menu-panel-up absolute bottom-full z-20 mb-2 w-56 origin-bottom rounded-xl border border-line bg-panel p-1 shadow-xl shadow-black/30"
              :class="collapsed ? 'left-0 md:left-0' : 'left-0'"
            >
              <p class="truncate px-3 py-2 text-xs text-muted">{{ userEmail }}</p>
              <button
                class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-muted transition-colors hover:bg-panel-raised hover:text-primary disabled:opacity-50"
                :disabled="signingOut"
                type="button"
                @click="signOut"
              >
                {{ signingOut ? "Signing out..." : "Sign out" }}
              </button>
            </div>
          </details>
        </div>
      </div>
    </aside>

    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <main class="min-h-0 min-w-0 flex-1 overflow-y-auto outline-none" tabindex="-1">
        <slot />
      </main>
    </div>
  </div>
</template>
