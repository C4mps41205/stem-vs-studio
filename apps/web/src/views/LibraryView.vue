<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import ProjectCard from "../components/ProjectCard.vue";
import { authState, logout } from "../services/auth";
import { createProjectLibrary, filterProjects, type ProjectFilter } from "../services/projects";
import { useRouter } from "vue-router";

const router = useRouter();
const { projects, status, error, load } = createProjectLibrary();
const search = ref("");
const statusFilter = ref<ProjectFilter>("all");
const sidebarCollapsed = ref(false);
const signingOut = ref(false);

const orderedProjects = computed(() => filterProjects(projects.value, "", "all"));
const visibleProjects = computed(() => filterProjects(projects.value, search.value, statusFilter.value));
const recentProjects = computed(() => orderedProjects.value.slice(0, 3));

onMounted(() => {
  void load();
});

function formatDuration(durationMs: number | null): string {
  if (!durationMs || durationMs <= 0) return "Duration unavailable";
  const totalSeconds = Math.floor(durationMs / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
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
  <div class="min-h-screen bg-canvas text-primary">
    <div class="flex min-h-screen max-w-screen-3xl">
      <aside
          class="hidden shrink-0 flex-col border-r border-line bg-panel/70 px-3 py-6 transition-[width] md:flex"
          :class="sidebarCollapsed ? 'w-20' : 'w-64'"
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
            <span v-if="!sidebarCollapsed" class="truncate font-semibold tracking-tight">Stem VS Studio</span>
          </RouterLink>
          <button
              aria-controls="primary-navigation"
              :aria-expanded="!sidebarCollapsed"
              :aria-label="sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'"
              class="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-panel-raised hover:text-primary"
              type="button"
              @click="sidebarCollapsed = !sidebarCollapsed"
          >
            <svg aria-hidden="true" class="size-4 transition-transform" :class="sidebarCollapsed ? 'rotate-180' : ''" fill="none" viewBox="0 0 24 24">
              <path d="m14 6-6 6 6 6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" />
            </svg>
          </button>
        </div>

        <nav id="primary-navigation" aria-label="Primary navigation" class="mt-10 space-y-2">
          <RouterLink
              aria-current="page"
              class="flex min-h-11 items-center gap-3 rounded-lg bg-panel-raised px-3 text-sm font-medium text-primary no-underline"
              :class="sidebarCollapsed ? 'justify-center px-0' : ''"
              :to="{ name: 'library' }"
              :title="sidebarCollapsed ? 'Library' : undefined"
              :aria-label="sidebarCollapsed ? 'Library' : undefined"
          >
            <svg aria-hidden="true" class="size-4 shrink-0 text-accent" fill="none" viewBox="0 0 24 24">
              <path d="M4 5.75A1.75 1.75 0 0 1 5.75 4h12.5A1.75 1.75 0 0 1 20 5.75v12.5A1.75 1.75 0 0 1 18.25 20H5.75A1.75 1.75 0 0 1 4 18.25V5.75Z" stroke="currentColor" stroke-width="1.5" />
              <path d="M8 8h8M8 12h8M8 16h4" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" />
            </svg>
            <span v-if="!sidebarCollapsed">Library</span>
          </RouterLink>
          <RouterLink
              class="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted no-underline transition-colors hover:bg-panel-raised hover:text-primary"
              :class="sidebarCollapsed ? 'justify-center px-0' : ''"
              :to="{ name: 'separation' }"
              :title="sidebarCollapsed ? 'Separate stems' : undefined"
              :aria-label="sidebarCollapsed ? 'Separate stems' : undefined"
          >
            <svg aria-hidden="true" class="size-4 shrink-0" fill="none" viewBox="0 0 24 24">
              <path d="M12 4v16M4 12h16M6.34 6.34l11.32 11.32m0-11.32L6.34 17.66" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" />
            </svg>
            <span v-if="!sidebarCollapsed">Separate stems</span>
          </RouterLink>
        </nav>

        <div v-if="!sidebarCollapsed" class="mt-auto rounded-2xl border border-line bg-panel p-4">
          <p class="text-xs font-semibold uppercase tracking-widest text-accent">Built for stems</p>
          <p class="mt-2 text-sm leading-6 text-muted">A focused space to separate a song and listen to each part.</p>
        </div>
      </aside>

      <div class="flex min-w-0 flex-1 flex-col max-w-8xl">
        <header class="border-b border-line px-5 py-4 sm:px-8">
          <div class="flex items-center justify-between md:hidden">
            <RouterLink class="flex items-center gap-2.5 text-sm font-semibold text-primary no-underline" :to="{ name: 'library' }">
              <span aria-hidden="true" class="flex size-8 items-center justify-center rounded-lg bg-accent text-xs font-bold text-canvas">SV</span>
              Stem VS Studio
            </RouterLink>
            <StatusBadge label="Signed in" status="succeeded" />
          </div>
          <nav aria-label="Mobile navigation" class="mt-4 flex gap-2 md:hidden">
            <RouterLink aria-current="page" class="rounded-lg bg-panel-raised px-3 py-2 text-sm font-medium text-primary no-underline" :to="{ name: 'library' }">
              Library
            </RouterLink>
            <RouterLink class="rounded-lg px-3 py-2 text-sm font-medium text-muted no-underline hover:bg-panel-raised hover:text-primary" :to="{ name: 'separation' }">
              Separate stems
            </RouterLink>
            <BaseButton class="ml-auto" :disabled="signingOut" type="button" variant="ghost" @click="signOut">
              {{ signingOut ? "Signing out..." : "Sign out" }}
            </BaseButton>
          </nav>
          <div class="hidden items-center justify-between md:flex">
            <p class="text-sm text-muted">Your audio workspace</p>
            <div class="flex items-center gap-4">
              <span class="max-w-56 truncate text-sm text-muted">{{ authState.user?.email }}</span>
              <StatusBadge label="Signed in" status="succeeded" />
              <BaseButton :disabled="signingOut" type="button" variant="ghost" @click="signOut">
                {{ signingOut ? "Signing out..." : "Sign out" }}
              </BaseButton>
            </div>
          </div>
        </header>

        <main id="library" class="mx-auto w-full max-w-7xl flex-1 px-5 py-8 sm:px-8 sm:py-10">
          <section aria-labelledby="page-title" class="rounded-3xl border border-line bg-panel p-5 shadow-xl shadow-black/10 sm:p-8">
            <div class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p class="text-xs font-semibold uppercase tracking-widest text-accent">Create new</p>
                <h1 id="page-title" class="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                  Your next mix starts here.
                </h1>
              </div>
              <p class="max-w-xl text-sm leading-6 text-muted">
                Separate a song into stems, then open a project to listen and fine-tune each track.
              </p>
            </div>
            <div class="mt-6 grid gap-3 sm:grid-cols-2">
              <RouterLink
                  class="group flex min-h-28 items-center gap-4 rounded-2xl border border-accent/30 bg-accent/[0.08] p-4 text-primary no-underline transition-colors hover:border-accent/70 hover:bg-accent/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:p-5"
                  :to="{ name: 'separation' }"
              >
                <span aria-hidden="true" class="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent text-canvas">
                  <svg class="size-6" fill="none" viewBox="0 0 24 24">
                    <path d="M12 4v16M4 12h16M6.34 6.34l11.32 11.32m0-11.32L6.34 17.66" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" />
                  </svg>
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold">Separate a song</span>
                  <span class="mt-1 block text-sm leading-5 text-muted">Upload audio and create a new stem project.</span>
                </span>
                <svg aria-hidden="true" class="size-5 shrink-0 text-muted transition-transform group-hover:translate-x-1 group-hover:text-accent" fill="none" viewBox="0 0 24 24">
                  <path d="M5 12h14m-6-6 6 6-6 6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" />
                </svg>
              </RouterLink>
              <a
                  class="group flex min-h-28 items-center gap-4 rounded-2xl border border-line bg-canvas/70 p-4 text-primary no-underline transition-colors hover:border-accent/50 hover:bg-panel-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:p-5"
                  href="#all-projects"
              >
                <span aria-hidden="true" class="flex size-12 shrink-0 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent">
                  <svg class="size-6" fill="none" viewBox="0 0 24 24">
                    <path d="M4.75 5.75A1.75 1.75 0 0 1 6.5 4h11a1.75 1.75 0 0 1 1.75 1.75v12.5A1.75 1.75 0 0 1 17.5 20h-11a1.75 1.75 0 0 1-1.75-1.75V5.75Z" stroke="currentColor" stroke-width="1.5" />
                    <path d="M8 9h8M8 12.5h8M8 16h5" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" />
                  </svg>
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold">Browse your projects</span>
                  <span class="mt-1 block text-sm leading-5 text-muted">Find a previous mix and continue where you left off.</span>
                </span>
                <svg aria-hidden="true" class="size-5 shrink-0 text-muted transition-transform group-hover:translate-x-1 group-hover:text-accent" fill="none" viewBox="0 0 24 24">
                  <path d="M5 12h14m-6-6 6 6-6 6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" />
                </svg>
              </a>
            </div>
          </section>

          <section v-if="status === 'idle' || status === 'loading'" aria-live="polite" class="mt-10">
            <BaseCard class="flex items-center gap-4 p-6">
              <StatusBadge label="Loading projects" status="running" />
              <p class="text-sm text-muted">Your library is loading.</p>
            </BaseCard>
          </section>

          <section v-else-if="status === 'error'" class="mt-10">
            <BaseCard class="p-6 sm:p-8">
              <p class="text-xs font-semibold uppercase tracking-widest text-rose-200">Could not load your library</p>
              <p class="mt-3 text-sm leading-6 text-muted" role="alert">{{ error }}</p>
              <BaseButton class="mt-5" type="button" variant="secondary" @click="load">Try again</BaseButton>
            </BaseCard>
          </section>

          <template v-else-if="projects.length === 0">
            <BaseCard class="mt-10 px-6 py-10 sm:px-10 sm:py-14">
              <div class="mx-auto flex max-w-xl flex-col items-center text-center">
                <span aria-hidden="true" class="flex size-14 items-center justify-center rounded-2xl border border-line bg-panel-raised text-accent">
                  <svg class="size-7" fill="none" viewBox="0 0 24 24">
                    <path d="M4 12h2l2-6 4 12 3-9 2 3h3" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" />
                  </svg>
                </span>
                <h2 class="mt-5 text-xl font-semibold tracking-tight sm:text-2xl">Your studio is ready for its first song</h2>
                <p class="mt-3 text-sm leading-6 text-muted sm:text-base">Your projects will appear here after you start a separation.</p>
                <BaseButton class="mt-6" :to="'/separate'" variant="primary">Separate a song</BaseButton>
              </div>
            </BaseCard>
          </template>

          <template v-else>
            <section aria-labelledby="recent-title" class="mt-10">
              <div class="mb-4 flex items-end justify-between gap-4">
                <div>
                  <p class="text-xs font-semibold uppercase tracking-widest text-muted">Pick up where you left off</p>
                  <h2 id="recent-title" class="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">Recent projects</h2>
                </div>
              </div>
              <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <ProjectCard v-for="project in recentProjects" :key="project.id" :project="project" />
              </div>
            </section>

            <section id="all-projects" aria-labelledby="all-projects-title" class="mt-12 scroll-mt-6">
              <div class="flex flex-col gap-4 border-b border-line pb-5 lg:flex-row lg:items-end lg:justify-between">
                <div>
                  <p class="text-xs font-semibold uppercase tracking-widest text-muted">Your work</p>
                  <h2 id="all-projects-title" class="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">All projects</h2>
                </div>
                <div class="grid gap-3 sm:grid-cols-[minmax(14rem,1fr)_12rem] lg:w-[32rem]">
                  <BaseInput
                      id="project-search"
                      v-model="search"
                      label="Search projects"
                      placeholder="Search by project name"
                      type="search"
                  />
                  <label class="grid gap-2 text-sm font-medium text-primary" for="project-status">
                    <span>Filter by status</span>
                    <select
                        id="project-status"
                        v-model="statusFilter"
                        class="min-h-11 rounded-lg border border-line bg-canvas px-3 text-sm text-primary focus:border-accent"
                    >
                      <option value="all">All statuses</option>
                      <option value="draft">Draft</option>
                      <option value="processing">Processing</option>
                      <option value="ready">Ready</option>
                      <option value="failed">Failed</option>
                    </select>
                  </label>
                </div>
              </div>

              <p v-if="visibleProjects.length === 0" class="mt-6 text-sm text-muted" role="status">
                No projects match your search and status filters.
              </p>
              <div v-else class="mt-5 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">
                <RouterLink
                    v-for="project in visibleProjects"
                    :key="project.id"
                    class="group grid min-w-0 gap-3 p-4 text-primary no-underline transition-colors hover:bg-panel-raised focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent sm:grid-cols-[minmax(0,1fr)_8rem_8rem_auto] sm:items-center sm:gap-5 sm:px-5"
                    :to="{ name: 'project', params: { projectId: project.id } }"
                >
                  <span class="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" class="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent">
                      <svg class="size-5" fill="none" viewBox="0 0 24 24">
                        <path d="M5 12h2l2-5 3 10 3-8 2 3h2" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" />
                      </svg>
                    </span>
                    <span class="min-w-0">
                      <span class="block truncate text-sm font-semibold">{{ project.name }}</span>
                      <span class="mt-1 block text-xs text-muted">{{ formatDuration(project.durationMs) }}</span>
                    </span>
                  </span>
                  <span class="text-xs text-muted sm:block">
                    <span class="block font-medium text-primary">Updated</span>
                    <span>{{ new Date(project.updatedAt).toLocaleDateString("en") }}</span>
                  </span>
                  <span class="sm:justify-self-start">
                    <StatusBadge :status="project.status" />
                  </span>
                  <svg aria-hidden="true" class="hidden size-4 text-muted transition-transform group-hover:translate-x-1 group-hover:text-accent sm:block" fill="none" viewBox="0 0 24 24">
                    <path d="M5 12h14m-6-6 6 6-6 6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" />
                  </svg>
                </RouterLink>
              </div>
            </section>
          </template>
        </main>
      </div>
    </div>
  </div>
</template>
