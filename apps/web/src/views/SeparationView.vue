<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref } from "vue";
import { useRouter } from "vue-router";
import BaseButton from "../components/ui/BaseButton.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import { ApiError } from "../services/api";
import {
  getProjectDetails,
  listProjects,
  type ProjectStatus,
  type ProjectSummary
} from "../services/projects";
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

defineOptions({ name: "SeparationView" });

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
const selectedModel = ref<SeparationModel>("5stems");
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

const recentProjects = ref<ProjectSummary[]>([]);
const recentStemCounts = ref<Record<string, number>>({});
const connection = ref<"checking" | "connected" | "offline">("checking");

const modelTags: Record<SeparationModel, string[]> = {
  "2stems": ["Vocals", "Accompaniment"],
  "4stems": ["Vocals", "Drums", "Bass", "Other"],
  "5stems": ["Vocals", "Drums", "Bass", "Piano", "Other"]
};

const modelStemCounts: Record<SeparationModel, number> = {
  "2stems": 2,
  "4stems": 4,
  "5stems": 5
};

const estimatedTracks = computed(() => modelStemCounts[selectedModel.value]);

async function loadRecent() {
  try {
    const projects = await listProjects();
    connection.value = "connected";
    recentProjects.value = projects.slice(0, 5);
    const counts: Record<string, number> = {};
    await Promise.allSettled(
      recentProjects.value.map(async (project) => {
        try {
          const details = await getProjectDetails(project.id);
          counts[project.id] = details.tracks.filter((track) => track.type === "stem").length;
        } catch {
          // The stem count is optional metadata in the recent list.
        }
      })
    );
    recentStemCounts.value = counts;
  } catch {
    connection.value = "offline";
  }
}

function timeAgo(isoDate: string): string {
  const elapsedMs = Date.now() - Date.parse(isoDate);
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return "just now";
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function recentStatusLabel(status: ProjectStatus): string {
  if (status === "ready") return "Completed";
  if (status === "processing") return "Processing";
  if (status === "failed") return "Failed";
  return "Draft";
}

function openRecent(projectId: string) {
  void router.push({ name: "project", params: { projectId } });
}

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

const IN_FLIGHT_STAGES: WorkflowStage[] = ["uploading", "confirming", "creating_project", "submitting_job", "queued", "running"];

// Kept alive across routes: leaving must not keep an upload/poll running in the
// background (it could navigate away unexpectedly), matching the old unmount behavior.
onDeactivated(() => {
  dragging.value = false;
  activeRequest?.abort();
});

onActivated(() => {
  void loadRecent();
  if (IN_FLIGHT_STAGES.includes(stage.value)) {
    stage.value = job.value ? "poll_error" : "error";
    error.value = "The last operation was interrupted when you left this page. Retry to continue.";
  }
});
</script>

<template>
  <div class="min-h-full bg-canvas text-primary">
    <div class="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div class="min-w-0">
          <p class="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">New separation</p>
          <h1 class="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Separate a song into stems</h1>
          <p class="mt-2 max-w-xl text-sm leading-6 text-muted">
            Upload one audio file, choose a separation model and follow the job status.
          </p>
        </div>
        <span
          class="inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-line bg-panel px-3 py-1.5 text-xs font-medium text-muted"
        >
          <span
            aria-hidden="true"
            class="size-1.5 rounded-full"
            :class="connection === 'connected' ? 'bg-emerald-400' : connection === 'checking' ? 'bg-amber-300' : 'bg-rose-400'"
          />
          {{ connection === "connected" ? "Connected" : connection === "checking" ? "Checking…" : "Offline" }}
        </span>
      </header>

      <form
        id="separation-form"
        class="mt-8 grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]"
        @submit.prevent="startSeparation"
      >
        <div class="min-w-0 space-y-6">
          <div
            class="rounded-xl border bg-panel p-5 transition-colors sm:p-6"
            :class="dragging ? 'border-accent/60 bg-accent/[0.04]' : 'border-line'"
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
            <label
              for="audio-file"
              class="flex cursor-pointer flex-col items-center rounded-lg px-2 py-8 text-center focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-accent"
            >
              <span class="flex size-12 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent">
                <i aria-hidden="true" class="fa-solid fa-upload text-xl" />
              </span>
              <span class="mt-4 text-sm font-medium">
                {{ selectedFile ? "Choose a different file" : "Drop an audio file here or browse" }}
              </span>
              <span class="mt-1.5 text-xs text-muted">
                {{ acceptedExtensions.toUpperCase() }} · up to {{ maxFileSizeLabel }}
              </span>
              <span class="mt-5 inline-flex min-h-9 items-center rounded-md border border-line px-4 text-xs font-semibold text-primary transition-colors hover:border-accent/50">
                Choose an audio file
              </span>
            </label>
            <p v-if="selectedFile" class="mt-3 break-all text-center text-xs text-muted">
              {{ selectedFile.name }} · {{ (selectedFile.size / (1024 * 1024)).toFixed(1) }} MB
            </p>
          </div>

          <div>
            <label for="project-name" class="text-xs font-semibold uppercase tracking-wider text-muted">
              Project name
            </label>
            <input
              id="project-name"
              v-model="projectName"
              class="mt-2 w-full rounded-md border border-line bg-transparent px-3 py-2 text-sm text-primary transition-colors placeholder:text-muted focus:border-accent/60 focus:outline-none disabled:opacity-60"
              :disabled="busy || Boolean(projectId)"
              :maxlength="120"
              name="projectName"
              placeholder="Enter project name..."
              required
            />
          </div>

          <p
            v-if="error"
            class="rounded-md border border-rose-300/30 bg-rose-300/5 px-3 py-2.5 text-sm leading-6 text-rose-200"
            role="alert"
          >
            {{ error }}
          </p>

          <section
            v-if="stage !== 'idle'"
            aria-live="polite"
            class="rounded-xl border border-line bg-panel p-4"
          >
            <div class="flex flex-wrap items-center justify-between gap-3">
              <StatusBadge :status="badgeStatus" :label="badgeLabel" />
              <span v-if="job" class="text-xs text-muted">Job status: {{ jobStatusLabel }}</span>
            </div>
            <p class="mt-3 text-sm leading-6 text-muted">{{ stageMessage }}</p>
            <p v-if="stage === 'failed' && job?.errorMessage" class="mt-2 text-sm text-rose-200">
              {{ job.errorMessage }}
            </p>
            <div class="mt-3 flex flex-wrap items-center gap-2">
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
          </section>

          <section>
            <h2 class="text-xs font-semibold uppercase tracking-wider text-muted">Recent</h2>
            <ul class="mt-2 border-t border-line">
              <li v-for="item in recentProjects" :key="item.id" class="border-b border-line">
                <button
                  class="flex w-full items-center gap-3 py-3 text-left text-sm transition-colors hover:text-accent"
                  type="button"
                  @click="openRecent(item.id)"
                >
                  <span class="min-w-0 flex-1 truncate font-medium">{{ item.name }}</span>
                  <span class="shrink-0 text-xs text-muted">
                    {{ recentStemCounts[item.id] !== undefined ? `${recentStemCounts[item.id]} stems` : "" }}
                  </span>
                  <span
                    class="shrink-0 text-xs"
                    :class="item.status === 'failed' ? 'text-rose-200' : 'text-muted'"
                  >
                    {{ recentStatusLabel(item.status) }}
                  </span>
                  <span class="w-14 shrink-0 text-right text-xs tabular-nums text-muted">{{ timeAgo(item.updatedAt) }}</span>
                </button>
              </li>
              <li v-if="!recentProjects.length" class="border-b border-line py-3 text-xs text-muted">
                {{ connection === "offline" ? "Recent projects are unavailable while offline." : "No recent separations yet." }}
              </li>
            </ul>
          </section>
        </div>

        <div class="min-w-0 space-y-4 lg:sticky lg:top-6">
          <h2 class="text-xs font-semibold uppercase tracking-wider text-muted">Separation model</h2>
          <div class="space-y-2" role="radiogroup" aria-label="Separation model">
            <button
              v-for="model in SEPARATION_MODELS"
              :key="model.value"
              :aria-checked="selectedModel === model.value"
              :disabled="busy"
              class="relative w-full rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
              :class="selectedModel === model.value ? 'border-accent/60 bg-accent/[0.04]' : 'border-line bg-panel hover:border-accent/30'"
              role="radio"
              type="button"
              @click="selectedModel = model.value"
            >
              <i
                v-if="selectedModel === model.value"
                aria-hidden="true"
                class="fa-solid fa-check absolute right-3 top-3 text-xs text-accent"
              />
              <p class="text-sm font-semibold">{{ model.label }}</p>
              <p class="mt-0.5 text-xs text-muted">{{ model.description }}</p>
              <div class="mt-2 flex flex-wrap gap-1">
                <span
                  v-for="tag in modelTags[model.value]"
                  :key="tag"
                  class="rounded border border-line px-1.5 py-0.5 text-[10px] text-muted"
                >
                  {{ tag }}
                </span>
              </div>
              <p v-if="model.value === '5stems'" class="mt-1.5 text-[11px] text-muted">
                Includes piano separation
              </p>
            </button>
          </div>
          <p class="text-xs text-muted">Estimated: ~45s · {{ estimatedTracks }} individual tracks</p>
          <BaseButton
            class="w-full"
            :disabled="busy || !selectedFile"
            type="submit"
            variant="primary"
          >
            {{ busy ? "Working..." : projectId ? "Retry separation" : stage === "error" ? "Retry this step" : "Upload and separate" }}
            <i aria-hidden="true" class="fa-solid fa-arrow-right text-base" />
          </BaseButton>
        </div>
      </form>
    </div>
  </div>
</template>
