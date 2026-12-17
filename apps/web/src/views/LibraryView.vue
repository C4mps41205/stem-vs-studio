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
    <div class="mx-auto flex min-h-screen max-w-screen-2xl">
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

      <div class="flex min-w-0 flex-1 flex-col">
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

        <main id="library" class="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8 sm:py-12">
          <section aria-labelledby="page-title" class="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
            <div class="max-w-3xl">
              <p class="text-xs font-semibold uppercase tracking-widest text-accent">Your library</p>
              <h1 id="page-title" class="mt-4 text-3xl font-semibold leading-tight tracking-tight sm:text-4xl xl:text-5xl">
                Make space for every part of your sound.
              </h1>
              <p class="mt-4 max-w-2xl text-base leading-7 text-muted sm:text-lg">
                Find your projects and open a workspace for the source and its available stems.
              </p>
            </div>
            <BaseButton :to="'/separate'" variant="primary">
              Separate a song
              <svg aria-hidden="true" class="size-4" fill="none" viewBox="0 0 24 24">
                <path d="M12 5v14m-7-7h14" stroke="currentColor" stroke-linecap="round" stroke-width="1.75" />
              </svg>
            </BaseButton>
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
                  <h2 id="recent-title" class="mt-2 text-xl font-semibold tracking-tight">Recent projects</h2>
                </div>
              </div>
              <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <ProjectCard v-for="project in recentProjects" :key="project.id" :project="project" />
              </div>
            </section>

            <section aria-labelledby="all-projects-title" class="mt-12">
              <div class="flex flex-col gap-4 border-b border-line pb-5 lg:flex-row lg:items-end lg:justify-between">
                <div>
                  <p class="text-xs font-semibold uppercase tracking-widest text-muted">Your work</p>
                  <h2 id="all-projects-title" class="mt-2 text-xl font-semibold tracking-tight">All projects</h2>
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
              <div v-else class="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <ProjectCard v-for="project in visibleProjects" :key="project.id" :project="project" />
              </div>
            </section>
          </template>
        </main>
      </div>
    </div>
  </div>
</template>
