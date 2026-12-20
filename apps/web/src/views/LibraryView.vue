<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from "vue";
import ActionBar from "../components/shell/ActionBar.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import SkeletonBlock from "../components/ui/SkeletonBlock.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import ProjectCard from "../components/ProjectCard.vue";
import { staggerStyle } from "../services/motion";
import { createProjectLibrary, filterProjects, type ProjectFilter } from "../services/projects";

defineOptions({ name: "LibraryView" });

const { projects, status, error, load } = createProjectLibrary();
const search = ref("");
const statusFilter = ref<ProjectFilter>("all");

const orderedProjects = computed(() => filterProjects(projects.value, "", "all"));
const visibleProjects = computed(() =>
  filterProjects(projects.value, search.value, statusFilter.value)
);
const recentProjects = computed(() => orderedProjects.value.slice(0, 3));
const initialLoading = computed(
  () => (status.value === "idle" || status.value === "loading") && projects.value.length === 0
);

let firstActivation = true;

onMounted(() => {
  void load();
});

// Kept alive across routes: refresh data on return without losing search/filter.
onActivated(() => {
  if (firstActivation) {
    firstActivation = false;
    return;
  }
  if (status.value === "loading") return;
  void load();
});

function formatDuration(durationMs: number | null): string {
  if (!durationMs || durationMs <= 0) return "Duration unavailable";
  const totalSeconds = Math.floor(durationMs / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}
</script>

<template>
  <div class="flex min-h-full flex-col">
    <div class="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-8 sm:py-8">
      <section
        aria-labelledby="page-title"
        class="rounded-3xl border border-line bg-panel p-5 shadow-xl shadow-black/10 sm:p-8"
      >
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
            <span
              aria-hidden="true"
              class="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent text-canvas"
            >
              <i class="fa-solid fa-scissors text-2xl" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block font-semibold">Separate a song</span>
              <span class="mt-1 block text-sm leading-5 text-muted"
                >Upload audio and create a new stem project.</span
              >
            </span>
            <i
              aria-hidden="true"
              class="fa-solid fa-arrow-right text-xl shrink-0 text-muted transition-transform group-hover:translate-x-1 group-hover:text-accent"
            />
          </RouterLink>
          <a
            class="group flex min-h-28 items-center gap-4 rounded-2xl border border-line bg-canvas/70 p-4 text-primary no-underline transition-colors hover:border-accent/50 hover:bg-panel-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:p-5"
            href="#all-projects"
          >
            <span
              aria-hidden="true"
              class="flex size-12 shrink-0 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent"
            >
              <i class="fa-solid fa-book-open text-2xl" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block font-semibold">Browse your projects</span>
              <span class="mt-1 block text-sm leading-5 text-muted"
                >Find a previous mix and continue where you left off.</span
              >
            </span>
            <i
              aria-hidden="true"
              class="fa-solid fa-arrow-right text-xl shrink-0 text-muted transition-transform group-hover:translate-x-1 group-hover:text-accent"
            />
          </a>
        </div>
      </section>

      <section v-if="initialLoading" aria-busy="true" aria-live="polite" class="mt-8">
        <span class="sr-only">Loading projects</span>
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <div v-for="index in 3" :key="index" class="rounded-2xl border border-line bg-panel p-5">
            <div class="flex items-center justify-between gap-3">
              <SkeletonBlock class="h-5 w-2/3" />
              <SkeletonBlock class="h-6 w-16 rounded-full" />
            </div>
            <SkeletonBlock class="mt-5 h-3 w-1/2" />
            <SkeletonBlock class="mt-2 h-3 w-2/5" />
            <SkeletonBlock class="mt-6 h-10 w-full rounded-lg" />
          </div>
        </div>
        <div class="mt-10 space-y-3">
          <SkeletonBlock class="h-6 w-40" />
          <div
            v-for="index in 4"
            :key="index"
            class="flex items-center gap-4 rounded-xl border border-line bg-panel p-4"
          >
            <SkeletonBlock class="size-10 shrink-0 rounded-xl" />
            <div class="flex-1 space-y-2">
              <SkeletonBlock class="h-4 w-1/3" />
              <SkeletonBlock class="h-3 w-1/5" />
            </div>
            <SkeletonBlock class="h-6 w-20 rounded-full" />
          </div>
        </div>
      </section>

      <section v-else-if="status === 'error'" class="mt-8">
        <BaseCard class="state-in p-6 sm:p-8">
          <p class="text-xs font-semibold uppercase tracking-widest text-rose-200">
            Could not load your library
          </p>
          <p class="mt-3 text-sm leading-6 text-muted" role="alert">{{ error }}</p>
          <BaseButton class="mt-5" type="button" variant="secondary" @click="load"
            >Try again</BaseButton
          >
        </BaseCard>
      </section>

      <template v-else-if="projects.length === 0">
        <BaseCard class="state-in mt-8 px-6 py-10 sm:px-10 sm:py-14">
          <div class="mx-auto flex max-w-xl flex-col items-center text-center">
            <span
              aria-hidden="true"
              class="flex size-14 items-center justify-center rounded-2xl border border-line bg-panel-raised text-accent"
            >
              <i class="fa-solid fa-wave-square text-3xl" />
            </span>
            <h2 class="mt-5 text-xl font-semibold tracking-tight sm:text-2xl">
              Your studio is ready for its first song
            </h2>
            <p class="mt-3 text-sm leading-6 text-muted sm:text-base">
              Your projects will appear here after you start a separation.
            </p>
            <BaseButton class="mt-6" :to="'/separate'" variant="primary"
              >Separate a song</BaseButton
            >
          </div>
        </BaseCard>
      </template>

      <template v-else>
        <section id="recent" aria-labelledby="recent-title" class="mt-8">
          <div class="mb-4 flex items-end justify-between gap-4">
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted">
                Pick up where you left off
              </p>
              <h2 id="recent-title" class="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
                Recent projects
              </h2>
            </div>
          </div>
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <ProjectCard
              v-for="(project, index) in recentProjects"
              :key="project.id"
              class="stagger-item"
              :project="project"
              :style="staggerStyle(index)"
            />
          </div>
        </section>

        <section id="all-projects" aria-labelledby="all-projects-title" class="mt-10 scroll-mt-6">
          <div
            class="flex flex-col gap-4 border-b border-line pb-5 lg:flex-row lg:items-end lg:justify-between"
          >
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted">Your work</p>
              <h2
                id="all-projects-title"
                class="mt-2 text-xl font-semibold tracking-tight sm:text-2xl"
              >
                All projects
              </h2>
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

          <p
            v-if="visibleProjects.length === 0"
            class="state-in mt-6 text-sm text-muted"
            role="status"
          >
            No projects match your search and status filters.
          </p>
          <div
            v-else
            class="mt-5 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel"
          >
            <RouterLink
              v-for="(project, index) in visibleProjects"
              :key="project.id"
              class="group stagger-item grid min-w-0 gap-3 p-4 text-primary no-underline transition-colors hover:bg-panel-raised focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent sm:grid-cols-[minmax(0,1fr)_8rem_8rem_auto] sm:items-center sm:gap-5 sm:px-5"
              :style="staggerStyle(index)"
              :to="{ name: 'project', params: { projectId: project.id } }"
            >
              <span class="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  class="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent"
                >
                  <i class="fa-solid fa-wave-square text-xl" />
                </span>
                <span class="min-w-0">
                  <span class="block truncate text-sm font-semibold">{{ project.name }}</span>
                  <span class="mt-1 block text-xs text-muted">{{
                    formatDuration(project.durationMs)
                  }}</span>
                </span>
              </span>
              <span class="text-xs text-muted sm:block">
                <span class="block font-medium text-primary">Updated</span>
                <span>{{ new Date(project.updatedAt).toLocaleDateString("en") }}</span>
              </span>
              <span class="sm:justify-self-start">
                <StatusBadge :status="project.status" />
              </span>
              <i
                aria-hidden="true"
                class="fa-solid fa-arrow-right hidden text-base text-muted transition-transform group-hover:translate-x-1 group-hover:text-accent sm:block"
              />
            </RouterLink>
          </div>
        </section>
      </template>
    </div>

    <ActionBar>
      <p class="mr-auto hidden text-xs text-muted sm:block">
        Separate a song into stems and start mixing.
      </p>
      <BaseButton to="/separate" variant="primary">
        New separation
        <i aria-hidden="true" class="fa-solid fa-arrow-right text-base" />
      </BaseButton>
    </ActionBar>
  </div>
</template>
