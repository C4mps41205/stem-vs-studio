<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import { ApiError } from "../services/api";
import { listProjects } from "../services/projects";
import {
  AUDIO_FILE_EXTENSIONS,
  completeAudioUpload,
  createProject,
  createSeparationJob,
  createUploadTicket,
  findResumableSeparationJob,
  MAX_AUDIO_FILE_BYTES,
  pollSeparationJob,
  separationErrorMessage,
  SEPARATION_MODELS,
  transferAudioFile,
  validateAudioFile,
  type SeparationJob,
  type SeparationModel,
  type UploadTicket
} from "../services/separation";

type WorkflowStage =
  | "idle"
  | "uploading"
  | "confirming"
  | "creating_project"
  | "submitting_job"
  | "queued"
  | "running"
  | "poll_error"
  | "failed"
  | "succeeded"
  | "error";

const router = useRouter();
const selectedFile = ref<File | null>(null);
const projectName = ref("");
const selectedModel = ref<SeparationModel>("2stems");
const uploadTicket = ref<UploadTicket | null>(null);
const uploadTransferred = ref(false);
const sourceFileId = ref<string | null>(null);
const projectId = ref<string | null>(null);
const job = ref<SeparationJob | null>(null);
const stage = ref<WorkflowStage>("idle");
const busy = ref(false);
const dragging = ref(false);
const error = ref("");
let activeRequest: AbortController | null = null;

const acceptedExtensions = AUDIO_FILE_EXTENSIONS.join(", ");
const maxFileSizeLabel = `${MAX_AUDIO_FILE_BYTES / (1024 * 1024)} MB`;
const modelDetails = computed(
  () => SEPARATION_MODELS.find((model) => model.value === selectedModel.value) ?? SEPARATION_MODELS[0]
);
const badgeStatus = computed(() => {
  if (job.value && ["queued", "running", "poll_error", "failed", "succeeded"].includes(stage.value)) {
    return job.value.status;
  }
  if (stage.value === "error" || stage.value === "failed") return "failed";
  if (stage.value === "idle") return "idle";
  return "running";
});
const badgeLabel = computed(() => {
  if (stage.value === "poll_error") return "Status check interrupted";
  if (stage.value === "error") return "Needs attention";
  if (stage.value === "uploading") return "Uploading source";
  if (stage.value === "confirming") return "Confirming upload";
  if (stage.value === "creating_project") return "Creating project";
  if (stage.value === "submitting_job") return "Submitting job";
  if (stage.value === "succeeded") return "Separation complete";
  if (stage.value === "failed") return "Separation failed";
  if (job.value) return job.value.status === "queued" ? "Queued by the API" : "Processing";
  return "Ready to upload";
});
const stageMessage = computed(() => {
  if (stage.value === "uploading") return "Uploading your audio file to private storage. This may take a few minutes.";
  if (stage.value === "confirming") return "The upload is complete; confirming the file with the API.";
  if (stage.value === "creating_project") return "Creating your project from the uploaded source.";
  if (stage.value === "submitting_job") return `Submitting the ${modelDetails.value.label} Spleeter job.`;
  if (stage.value === "queued") return "The API reports that your job is queued.";
  if (stage.value === "running") return "The API reports that Spleeter is processing your audio.";
  if (stage.value === "poll_error") return "The last reported job state is shown below. The job may still be processing.";
  if (stage.value === "failed") return "The API reported that this separation failed. You can retry without uploading the file again.";
  if (stage.value === "succeeded") return "The API reported success. Opening the project workspace.";
  if (stage.value === "error") return "This step did not complete. Retry it or start a fresh upload.";
  return "Your source is not uploaded until you start the separation.";
});
const jobStatusLabel = computed(() => {
  if (!job.value) return "";
  return job.value.status === "queued"
    ? "Queued"
    : job.value.status === "running"
      ? "Processing"
      : job.value.status === "succeeded"
        ? "Succeeded"
        : "Failed";
});

function resetWorkflow() {
  activeRequest?.abort();
  activeRequest = null;
  uploadTicket.value = null;
  uploadTransferred.value = false;
  sourceFileId.value = null;
  projectId.value = null;
  job.value = null;
  stage.value = "idle";
  busy.value = false;
  error.value = "";
}

function deriveProjectName(file: File): string {
  const withoutExtension = file.name.replace(/\.[^.]+$/, "").trim();
  return (withoutExtension || file.name).slice(0, 120);
}

function selectFile(file: File | undefined) {
  if (!file || busy.value) return;
  resetWorkflow();
  const validationError = validateAudioFile(file);
  if (validationError) {
    selectedFile.value = null;
    projectName.value = "";
    error.value = validationError;
    return;
  }
  selectedFile.value = file;
  projectName.value = deriveProjectName(file);
}

function onFileChange(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  selectFile(input.files?.[0]);
  input.value = "";
}

function onDrop(event: DragEvent) {
  if (busy.value) return;
  dragging.value = false;
  const files = event.dataTransfer?.files;
  if (!files?.length) {
    error.value = "Drop one audio file to continue.";
    return;
  }
  if (files.length > 1) {
    resetWorkflow();
    selectedFile.value = null;
    projectName.value = "";
    error.value = "Choose one audio file at a time.";
    return;
  }
  selectFile(files[0]);
}

async function findProjectForUploadedFile(fileId: string): Promise<string | null> {
  const projects = await listProjects();
  return projects.find((project) => project.sourceFileId === fileId)?.id ?? null;
}

async function openWorkspace() {
  stage.value = "succeeded";
  if (projectId.value) {
    try {
      await router.replace({
        name: "project",
        params: { projectId: projectId.value },
        query: job.value ? { jobId: job.value.id } : undefined
      });
    } catch {
      error.value = "Your separation succeeded, but the project workspace could not be opened. Use the project library to continue.";
    }
  }
}

async function watchJob(signal: AbortSignal) {
  if (!job.value) return;
  stage.value = job.value.status === "queued" ? "queued" : "running";
  try {
    const finishedJob = await pollSeparationJob(job.value.id, {
      signal,
      onUpdate: (updatedJob) => {
        job.value = updatedJob;
        if (updatedJob.status === "queued" || updatedJob.status === "running") {
          stage.value = updatedJob.status;
        }
      }
    });
    job.value = finishedJob;
    if (finishedJob.status === "succeeded") {
      await openWorkspace();
    } else {
      stage.value = "failed";
      error.value = finishedJob.errorMessage || "Spleeter could not process this audio file.";
    }
  } catch (caught) {
    if (signal.aborted) return;
    stage.value = "poll_error";
    error.value = separationErrorMessage(caught);
  }
}

async function submitJob(signal: AbortSignal) {
  if (!projectId.value) return;
  stage.value = "submitting_job";
  let createdJob: SeparationJob;
  try {
    createdJob = await createSeparationJob(projectId.value, selectedModel.value, signal);
  } catch (creationError) {
    if (
      !(creationError instanceof ApiError) ||
      (creationError.status !== 0 &&
        creationError.status < 500 &&
        creationError.code !== "active_job_exists")
    ) {
      throw creationError;
    }

    const resumableJob = await findResumableSeparationJob(projectId.value, selectedModel.value, signal);
    if (!resumableJob) throw creationError;
    createdJob = resumableJob;
  }
  job.value = createdJob;
  if (createdJob.status === "failed") {
    stage.value = "failed";
    error.value = createdJob.errorMessage || "Spleeter could not process this audio file.";
    return;
  }
  if (createdJob.status === "succeeded") {
    await openWorkspace();
    return;
  }
  await watchJob(signal);
}

async function startSeparation() {
  if (busy.value) return;
  error.value = "";
  if (!selectedFile.value) {
    error.value = "Choose an audio file before starting a separation.";
    return;
  }
  if (!projectName.value.trim()) {
    error.value = "Enter a project name.";
    return;
  }

  const validationError = validateAudioFile(selectedFile.value);
  if (validationError) {
    error.value = validationError;
    return;
  }

  busy.value = true;
  const controller = new AbortController();
  activeRequest = controller;
  try {
    if (!uploadTicket.value) {
      stage.value = "uploading";
      uploadTicket.value = await createUploadTicket(selectedFile.value, controller.signal);
    }
    if (!uploadTransferred.value) {
      stage.value = "uploading";
      await transferAudioFile(selectedFile.value, uploadTicket.value, controller.signal);
      uploadTransferred.value = true;
    }
    if (!sourceFileId.value) {
      stage.value = "confirming";
      await completeAudioUpload(uploadTicket.value.fileId, controller.signal);
      sourceFileId.value = uploadTicket.value.fileId;
    }
    if (!projectId.value) {
      stage.value = "creating_project";
      try {
        const project = await createProject(projectName.value.trim(), sourceFileId.value, controller.signal);
        projectId.value = project.id;
      } catch (creationError) {
        const recoveredProjectId = await findProjectForUploadedFile(sourceFileId.value);
        if (recoveredProjectId) {
          projectId.value = recoveredProjectId;
        } else {
          throw creationError;
        }
      }
    }
    await submitJob(controller.signal);
  } catch (caught) {
    if (controller.signal.aborted) return;
    stage.value = "error";
    error.value = separationErrorMessage(caught);
  } finally {
    if (activeRequest === controller) activeRequest = null;
    busy.value = false;
  }
}

async function retryStatusCheck() {
  if (busy.value || !job.value) return;
  error.value = "";
  busy.value = true;
  const controller = new AbortController();
  activeRequest = controller;
  try {
    await watchJob(controller.signal);
  } finally {
    if (activeRequest === controller) activeRequest = null;
    busy.value = false;
  }
}

function restartUpload() {
  if (busy.value) return;
  resetWorkflow();
}

onBeforeUnmount(() => {
  activeRequest?.abort();
});
</script>

<template>
  <main class="min-h-screen bg-canvas px-5 py-8 text-primary sm:px-8 sm:py-12">
    <div class="mx-auto max-w-3xl">
      <RouterLink class="text-sm font-medium text-accent underline-offset-4 hover:underline" :to="{ name: 'library' }">
        Back to library
      </RouterLink>

      <header class="mt-8">
        <p class="text-xs font-semibold uppercase tracking-widest text-accent">New separation</p>
        <h1 class="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Separate a song into stems</h1>
        <p class="mt-3 max-w-2xl text-sm leading-6 text-muted">
          Upload one audio file, choose a Spleeter model, and follow the real job status from the API.
        </p>
      </header>

      <BaseCard class="mt-8 p-5 sm:p-8">
        <div
          class="rounded-2xl border border-dashed p-6 text-center transition-colors sm:p-10"
          :class="dragging ? 'border-accent bg-accent/10' : 'border-line bg-canvas'"
          @dragenter.prevent="dragging = true"
          @dragover.prevent="dragging = true"
          @dragleave.prevent="dragging = false"
          @drop.prevent="onDrop"
        >
          <input
            id="audio-file"
            class="sr-only"
            :disabled="busy"
            type="file"
            :accept="AUDIO_FILE_EXTENSIONS.join(',')"
            @change="onFileChange"
          />
          <label for="audio-file" class="block cursor-pointer rounded-xl focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-accent">
            <span class="mx-auto flex size-12 items-center justify-center rounded-xl bg-panel-raised text-accent">
              <svg aria-hidden="true" class="size-6" fill="none" viewBox="0 0 24 24">
                <path d="M12 16V4m0 0L7 9m5-5 5 5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" />
              </svg>
            </span>
            <span class="mt-4 block font-semibold">{{ selectedFile ? "Choose a different file" : "Drop a song here or browse" }}</span>
            <span class="mt-2 block text-sm text-muted">{{ acceptedExtensions.toUpperCase() }} audio · up to {{ maxFileSizeLabel }}</span>
          </label>
          <p v-if="selectedFile" class="mt-4 break-all text-sm text-primary">
            {{ selectedFile.name }} · {{ (selectedFile.size / (1024 * 1024)).toFixed(1) }} MB
          </p>
        </div>

        <form class="mt-7 grid gap-6" @submit.prevent="startSeparation">
          <BaseInput
            id="project-name"
            v-model="projectName"
            :disabled="busy || Boolean(projectId)"
            label="Project name"
            :max-length="120"
            name="projectName"
            required
          />

          <fieldset>
            <legend class="text-sm font-medium text-primary">Separation model</legend>
            <div class="mt-3 grid gap-3 sm:grid-cols-3">
              <label
                v-for="model in SEPARATION_MODELS"
                :key="model.value"
                class="cursor-pointer rounded-xl border p-4 transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
                :class="selectedModel === model.value ? 'border-accent bg-accent/10' : 'border-line bg-canvas hover:border-accent/50'"
              >
                <input
                  v-model="selectedModel"
                  class="sr-only"
                  type="radio"
                  name="separationModel"
                  :value="model.value"
                  :disabled="busy"
                />
                <span class="flex items-center justify-between gap-2 font-semibold">
                  {{ model.label }}
                  <span aria-hidden="true" class="size-2 rounded-full" :class="selectedModel === model.value ? 'bg-accent' : 'bg-line'" />
                </span>
                <span class="mt-2 block text-xs leading-5 text-muted">{{ model.description }}</span>
              </label>
            </div>
          </fieldset>

          <p v-if="error" class="rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-3 text-sm leading-6 text-rose-200" role="alert">
            {{ error }}
          </p>

          <section
            v-if="stage !== 'idle'"
            aria-live="polite"
            class="rounded-xl border border-line bg-canvas p-4"
          >
            <div class="flex flex-wrap items-center justify-between gap-3">
              <StatusBadge :status="badgeStatus" :label="badgeLabel" />
              <span v-if="job" class="text-xs text-muted">Job status: {{ jobStatusLabel }}</span>
            </div>
            <p class="mt-3 text-sm leading-6 text-muted">{{ stageMessage }}</p>
            <p v-if="stage === 'failed' && job?.errorMessage" class="mt-2 text-sm text-rose-200">
              {{ job.errorMessage }}
            </p>
          </section>

          <div class="flex flex-wrap gap-3">
            <BaseButton
              :disabled="busy || !selectedFile"
              type="submit"
              variant="primary"
            >
              {{ busy ? "Working..." : projectId ? "Retry separation" : stage === "error" ? "Retry this step" : "Upload and separate" }}
            </BaseButton>
            <BaseButton
              v-if="stage === 'poll_error' && job"
              :disabled="busy"
              type="button"
              variant="secondary"
              @click="retryStatusCheck"
            >
              Retry status check
            </BaseButton>
            <BaseButton
              v-if="uploadTicket && !sourceFileId && !projectId && stage === 'error'"
              :disabled="busy"
              type="button"
              variant="secondary"
              @click="restartUpload"
            >
              Start a fresh upload
            </BaseButton>
          </div>
        </form>
      </BaseCard>
    </div>
  </main>
</template>
