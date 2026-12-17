<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import { errorMessage } from "../services/api";
import { getProjectDetails, type ProjectDetails } from "../services/projects";
import { getSeparationJob, SEPARATION_MODELS } from "../services/separation";

const route = useRoute();
const project = ref<ProjectDetails | null>(null);
const loadState = ref<"loading" | "ready" | "error">("loading");
const error = ref("");
const modelNotice = ref("");
const separationModel = ref<string | null>(null);
const stems = computed(() => project.value?.tracks.filter((track) => track.type === "stem") ?? []);
const separationModelLabel = computed(
  () => SEPARATION_MODELS.find((model) => model.value === separationModel.value)?.label ?? null
);
let requestVersion = 0;

async function loadProject() {
  const currentRequest = ++requestVersion;
  loadState.value = "loading";
  error.value = "";
  modelNotice.value = "";
  separationModel.value = null;
  const projectId = route.params.projectId;
  if (typeof projectId !== "string" || !projectId) {
    loadState.value = "error";
    error.value = "The project identifier is missing.";
    return;
  }

  try {
    const details = await getProjectDetails(projectId);
    if (currentRequest !== requestVersion) return;
    project.value = details;
    loadState.value = "ready";

    const jobId = route.query.jobId;
    if (typeof jobId === "string" && jobId) {
      try {
        const job = await getSeparationJob(jobId);
        if (currentRequest !== requestVersion) return;
        if (job.projectId !== projectId || job.status !== "succeeded" || !job.model) {
          modelNotice.value = "The selected separation model could not be verified.";
        } else {
          separationModel.value = job.model;
        }
      } catch (caught) {
        if (currentRequest !== requestVersion) return;
        modelNotice.value = errorMessage(caught, "The selected separation model could not be verified.");
      }
    }
  } catch (caught) {
    if (currentRequest !== requestVersion) return;
    loadState.value = "error";
    error.value = errorMessage(caught, "Unable to load this project.");
  }
}

watch(() => route.params.projectId, () => {
  void loadProject();
}, { immediate: true });
</script>

<template>
  <main class="min-h-screen bg-canvas px-5 py-8 text-primary sm:px-8 sm:py-12">
    <div class="mx-auto max-w-5xl">
      <RouterLink class="text-sm font-medium text-accent underline-offset-4 hover:underline" :to="{ name: 'library' }">
        Back to library
      </RouterLink>

      <section v-if="loadState === 'loading'" aria-live="polite" class="mt-8">
        <BaseCard class="p-6">
          <StatusBadge label="Loading project" status="running" />
          <p class="mt-4 text-sm text-muted">Project details are loading.</p>
        </BaseCard>
      </section>

      <section v-else-if="loadState === 'error'" class="mt-8">
        <BaseCard class="p-6">
          <p class="text-sm text-rose-200" role="alert">{{ error }}</p>
          <BaseButton class="mt-5" type="button" variant="secondary" @click="loadProject">Try again</BaseButton>
        </BaseCard>
      </section>

      <template v-else-if="project">
        <header class="mt-8 flex flex-col gap-4 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div class="min-w-0">
            <p class="text-xs font-semibold uppercase tracking-widest text-accent">Project workspace</p>
            <h1 class="mt-3 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{{ project.name }}</h1>
            <p class="mt-3 text-sm text-muted">Created {{ new Date(project.createdAt).toLocaleDateString("en") }}</p>
            <p v-if="separationModelLabel" class="mt-2 text-sm text-muted">Separated with Spleeter {{ separationModelLabel }}</p>
            <p v-else-if="modelNotice" class="mt-2 text-sm text-muted" role="status">{{ modelNotice }}</p>
          </div>
          <StatusBadge :status="project.status" />
        </header>

        <BaseCard class="mt-8 p-5 sm:p-7">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted">Available output</p>
              <h2 class="mt-2 text-xl font-semibold tracking-tight">Stems</h2>
            </div>
            <p class="text-sm text-muted">{{ stems.length }} available</p>
          </div>

          <ul v-if="stems.length" class="mt-5 grid gap-3 sm:grid-cols-2">
            <li v-for="stem in stems" :key="stem.id" class="rounded-xl border border-line bg-canvas px-4 py-3">
              <p class="font-medium">{{ stem.name }}</p>
              <p v-if="stem.stemKind" class="mt-1 text-xs capitalize text-muted">{{ stem.stemKind }}</p>
            </li>
          </ul>
          <p v-else class="mt-5 rounded-xl border border-line bg-canvas p-4 text-sm leading-6 text-muted">
            No stems are available yet. They will appear here after a separation succeeds.
          </p>
          <p class="mt-5 text-xs leading-5 text-muted">
            Synchronized playback and track controls are part of the next workspace milestone.
          </p>
        </BaseCard>

        <BaseButton class="mt-6" :to="'/separate'" variant="primary">Separate another song</BaseButton>
      </template>
    </div>
  </main>
</template>
