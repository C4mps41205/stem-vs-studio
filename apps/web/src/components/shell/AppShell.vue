<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { authState, logout } from "../../services/auth";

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

const userEmail = computed(() => authState.user?.email ?? "Signed in");
const initials = computed(() => {
  const email = authState.user?.email;
  return email ? email.slice(0, 2).toUpperCase() : "SV";
});

const icons: Record<string, string[]> = {
  library: [
    "M4 5.75A1.75 1.75 0 0 1 5.75 4h12.5A1.75 1.75 0 0 1 20 5.75v12.5A1.75 1.75 0 0 1 18.25 20H5.75A1.75 1.75 0 0 1 4 18.25V5.75Z",
    "M8 8h8M8 12h8M8 16h4"
  ],
  separation: ["M12 4v16M4 12h16M6.34 6.34l11.32 11.32m0-11.32L6.34 17.66"],
  projects: ["M4 6h16M4 12h16M4 18h10"],
  recent: ["M12 8v4l3 2", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z"],
  upload: ["M12 16V4m0 0L7 9m5-5 5 5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"]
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
          <svg aria-hidden="true" class="size-4 transition-transform" :class="collapsed ? 'rotate-180' : ''" fill="none" viewBox="0 0 24 24">
            <path d="m14 6-6 6 6 6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" />
          </svg>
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
                class="flex min-h-11 items-center justify-center gap-3 rounded-lg px-3 text-sm font-medium no-underline transition-colors md:justify-start"
                :class="isActive(item) ? 'bg-panel-raised text-primary' : 'text-muted hover:bg-panel-raised hover:text-primary'"
                :title="collapsed ? item.label : undefined"
                :to="item.to"
              >
                <svg aria-hidden="true" class="size-4 shrink-0" :class="isActive(item) ? 'text-accent' : ''" fill="none" viewBox="0 0 24 24">
                  <path
                    v-for="(d, index) in icons[item.icon]"
                    :key="index"
                    :d="d"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.5"
                  />
                </svg>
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
          >
            All projects
          </RouterLink>
          <RouterLink
            class="block rounded-md px-3 py-1.5 text-xs text-muted no-underline hover:bg-panel-raised hover:text-primary"
            :to="{ name: 'separation' }"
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
              <svg
                v-if="!collapsed"
                aria-hidden="true"
                class="hidden size-4 shrink-0 text-muted transition-transform group-open:rotate-180 md:block"
                fill="none"
                viewBox="0 0 24 24"
              >
                <path d="m6 9 6 6 6-6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" />
              </svg>
            </summary>
            <div
              class="absolute bottom-full z-20 mb-2 w-56 rounded-xl border border-line bg-panel p-1 shadow-xl shadow-black/30"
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
      <main class="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <slot />
      </main>
      <div v-if="$slots['action-bar']" class="border-t border-line bg-panel/95 backdrop-blur">
        <div class="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-8">
          <slot name="action-bar" />
        </div>
      </div>
    </div>
  </div>
</template>
