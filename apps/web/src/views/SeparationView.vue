<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref } from "vue";
import { useRouter } from "vue-router";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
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
  type UploadTicket,
} from "../services/separation";
import {
  getSeparationModel,
  modelsForEngine,
  SEPARATION_ENGINES,
  STEM_LABELS,
} from "../services/separation-models";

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

type StepId = 1 | 2 | 3;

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
const currentStep = ref<StepId>(1);
const visitedStep3 = ref(false);
let activeRequest: AbortController | null = null;

const steps = [
  { id: 1 as const, label: "Source", icon: "fa-file-audio" },
  { id: 2 as const, label: "Model", icon: "fa-sliders" },
  { id: 3 as const, label: "Separate", icon: "fa-wand-magic-sparkles" },
];

const connection = ref<"checking" | "connected" | "offline">("checking");

async function checkConnection() {
  try {
    await listProjects();
    connection.value = "connected";
  } catch {
    connection.value = "offline";
  }
}

const acceptedExtensions = AUDIO_FILE_EXTENSIONS.join(", ");
const maxFileSizeLabel = `${MAX_AUDIO_FILE_BYTES / (1024 * 1024)} MB`;
const modelDetails = computed(
  () => getSeparationModel(selectedModel.value) ?? SEPARATION_MODELS[0]
);
const estimatedTracks = computed(() => modelDetails.value.stems.length);
const estimatedTimeLabel = computed(() => modelDetails.value.estimatedTime);
const selectedEngineLabel = computed(
  () =>
    SEPARATION_ENGINES.find((engine) => engine.id === modelDetails.value.engine)?.label ??
    "Spleeter"
);
const selectedEngineVendor = computed(
  () => SEPARATION_ENGINES.find((engine) => engine.id === modelDetails.value.engine)?.vendor ?? ""
);
const canContinueToModel = computed(
  () => !busy.value && Boolean(selectedFile.value) && projectName.value.trim().length > 0
);
const canReview = computed(() => !busy.value && Boolean(getSeparationModel(selectedModel.value)));
const hasJobState = computed(() => stage.value !== "idle");

const badgeStatus = computed(() => {
  if (
    job.value &&
    ["queued", "running", "poll_error", "failed", "succeeded"].includes(stage.value)
  ) {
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
  if (stage.value === "uploading")
    return "Uploading your audio file to private storage. This may take a few minutes.";
  if (stage.value === "confirming")
    return "The upload is complete; confirming the file with the API.";
  if (stage.value === "creating_project") return "Creating your project from the uploaded source.";
  if (stage.value === "submitting_job")
    return `Submitting the ${modelDetails.value.label} separation job.`;
  if (stage.value === "queued") return "The API reports that your job is queued.";
  if (stage.value === "running")
    return `The API reports that ${selectedEngineLabel.value} is processing your audio.`;
  if (stage.value === "poll_error")
    return "The last reported job state is shown below. The job may still be processing.";
  if (stage.value === "failed")
    return "The API reported that this separation failed. You can retry without uploading the file again.";
  if (stage.value === "succeeded")
    return "The API reported success. Opening the project workspace.";
  if (stage.value === "error")
    return "This step did not complete. Retry it or start a fresh upload.";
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

function isStepComplete(stepId: StepId): boolean {
  if (stepId === 1) return Boolean(selectedFile.value) && projectName.value.trim().length > 0;
  if (stepId === 2) return visitedStep3.value && Boolean(getSeparationModel(selectedModel.value));
  return stage.value === "succeeded";
}

function canNavigateToStep(stepId: StepId): boolean {
  if (busy.value) return false;
  if (stepId === currentStep.value) return false;
  if (stepId === 1) return true;
  if (stepId === 2) return Boolean(selectedFile.value) && projectName.value.trim().length > 0;
  return (
    Boolean(selectedFile.value) &&
    projectName.value.trim().length > 0 &&
    Boolean(getSeparationModel(selectedModel.value))
  );
}

function goToStep(stepId: StepId) {
  if (!canNavigateToStep(stepId)) return;
  if (stepId === 3) visitedStep3.value = true;
  currentStep.value = stepId;
}

function continueToModel() {
  if (!canContinueToModel.value) return;
  currentStep.value = 2;
}

function goToReview() {
  if (!canReview.value) return;
  visitedStep3.value = true;
  currentStep.value = 3;
}

function onProjectNameKeydown(event: KeyboardEvent) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  continueToModel();
}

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
  currentStep.value = 1;
  visitedStep3.value = false;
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
        query: job.value ? { jobId: job.value.id } : undefined,
      });
    } catch {
      error.value =
        "Your separation succeeded, but the project workspace could not be opened. Use the project library to continue.";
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
      },
    });
    job.value = finishedJob;
    if (finishedJob.status === "succeeded") {
      await openWorkspace();
    } else {
      stage.value = "failed";
      error.value =
        finishedJob.errorMessage || "The separation model could not process this audio file.";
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

    const resumableJob = await findResumableSeparationJob(
      projectId.value,
      selectedModel.value,
      signal
    );
    if (!resumableJob) throw creationError;
    createdJob = resumableJob;
  }
  job.value = createdJob;
  if (createdJob.status === "failed") {
    stage.value = "failed";
    error.value =
      createdJob.errorMessage || "The separation model could not process this audio file.";
    return;
  }
  if (createdJob.status === "succeeded") {
    await openWorkspace();
    return;
  }
  await watchJob(signal);
}

async function startSeparation() {
  if (busy.value || currentStep.value !== 3) return;
  error.value = "";
  if (!selectedFile.value) {
    error.value = "Choose an audio file before starting a separation.";
    currentStep.value = 1;
    return;
  }
  if (!projectName.value.trim()) {
    error.value = "Enter a project name.";
    currentStep.value = 1;
    return;
  }

  const validationError = validateAudioFile(selectedFile.value);
  if (validationError) {
    error.value = validationError;
    currentStep.value = 1;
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
        const project = await createProject(
          projectName.value.trim(),
          sourceFileId.value,
          controller.signal
        );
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
    currentStep.value = 3;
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

const IN_FLIGHT_STAGES: WorkflowStage[] = [
  "uploading",
  "confirming",
  "creating_project",
  "submitting_job",
  "queued",
  "running",
];

onDeactivated(() => {
  dragging.value = false;
  activeRequest?.abort();
});

onActivated(() => {
  void checkConnection();
  if (IN_FLIGHT_STAGES.includes(stage.value)) {
    stage.value = job.value ? "poll_error" : "error";
    error.value = "The last operation was interrupted when you left this page. Retry to continue.";
    currentStep.value = 3;
  }
});
</script>
<template>
  <div class="min-h-full bg-canvas text-primary">
    <div class="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div class="min-w-0">
          <p class="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">
            New separation
          </p>
          <h1 class="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            Separate a song into stems
          </h1>
          <p class="mt-2 hidden max-w-xl text-sm leading-6 text-muted sm:block">
            Upload one audio file, choose a separation model, then review and start the job.
          </p>
        </div>
        <span
          class="inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-line bg-panel px-3 py-1.5 text-xs font-medium text-muted"
        >
          <span
            aria-hidden="true"
            class="size-1.5 rounded-full"
            :class="
              connection === 'connected'
                ? 'bg-emerald-400'
                : connection === 'checking'
                  ? 'bg-amber-300'
                  : 'bg-rose-400'
            "
          />
          {{
            connection === "connected"
              ? "Connected"
              : connection === "checking"
                ? "Checking…"
                : "Offline"
          }}
        </span>
      </header>

      <nav aria-label="Separation steps" class="mt-6 sm:mt-8">
        <ol class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <li v-for="(step, index) in steps" :key="step.id">
            <button
              :data-testid="`step-${step.label.toLowerCase()}`"
              type="button"
              :disabled="!canNavigateToStep(step.id) && step.id !== currentStep"
              :aria-current="currentStep === step.id ? 'step' : undefined"
              :aria-label="`Step ${step.id}: ${step.label}${isStepComplete(step.id) ? ', completed' : ''}`"
              class="flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
              :class="
                currentStep === step.id
                  ? 'border-accent/60 bg-accent/[0.06] text-primary'
                  : isStepComplete(step.id)
                    ? 'border-line bg-panel text-primary hover:border-accent/40'
                    : 'border-line bg-panel/60 text-muted'
              "
              @click="goToStep(step.id)"
            >
              <span
                class="flex size-9 shrink-0 items-center justify-center rounded-lg border text-sm"
                :class="
                  currentStep === step.id
                    ? 'border-accent/50 bg-accent/10 text-accent'
                    : isStepComplete(step.id)
                      ? 'border-emerald-300/30 bg-emerald-300/10 text-emerald-200'
                      : 'border-line bg-panel-raised text-muted'
                "
              >
                <i
                  v-if="isStepComplete(step.id) && currentStep !== step.id"
                  aria-hidden="true"
                  class="fa-solid fa-check"
                />
                <i v-else aria-hidden="true" class="fa-solid" :class="step.icon" />
              </span>
              <span class="min-w-0">
                <span
                  class="block text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
                >
                  Step {{ index + 1 }}
                </span>
                <span class="mt-0.5 block text-sm font-semibold">{{ step.label }}</span>
              </span>
            </button>
          </li>
        </ol>
      </nav>

      <form id="separation-form" class="mt-6 sm:mt-8" novalidate @submit.prevent="startSeparation">
        <!-- Step 1: Source -->
        <div
          v-if="currentStep === 1"
          class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]"
        >
          <BaseCard class="p-5 sm:p-6">
            <div class="flex items-center gap-2">
              <i aria-hidden="true" class="fa-solid fa-file-audio text-accent" />
              <h2 class="text-sm font-semibold">Audio source</h2>
            </div>
            <p class="mt-2 text-sm leading-6 text-muted">
              Choose one audio file to upload to private storage.
            </p>

            <div
              data-testid="audio-dropzone"
              class="mt-5 rounded-xl border border-dashed p-5 transition-colors sm:p-6"
              :class="dragging ? 'border-accent/70 bg-accent/[0.05]' : 'border-line bg-canvas/40'"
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
                class="flex cursor-pointer flex-col items-center rounded-lg px-2 py-6 text-center focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-accent sm:py-8"
              >
                <span
                  class="flex size-12 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent"
                >
                  <i aria-hidden="true" class="fa-solid fa-upload text-xl" />
                </span>
                <span class="mt-4 text-sm font-medium">
                  {{
                    selectedFile ? "Choose a different file" : "Drop an audio file here or browse"
                  }}
                </span>
                <span class="mt-1.5 break-words px-2 text-xs text-muted">
                  {{ acceptedExtensions.toUpperCase() }} · up to {{ maxFileSizeLabel }}
                </span>
                <span
                  class="mt-5 inline-flex min-h-9 w-full items-center justify-center rounded-md border border-line px-4 text-xs font-semibold text-primary transition-colors hover:border-accent/50 sm:w-auto"
                >
                  Choose an audio file
                </span>
              </label>
              <p v-if="selectedFile" class="mt-3 break-all text-center text-xs text-muted">
                {{ selectedFile.name }} · {{ (selectedFile.size / (1024 * 1024)).toFixed(1) }} MB
              </p>
            </div>
          </BaseCard>

          <BaseCard class="p-5 sm:p-6">
            <div class="flex items-center gap-2">
              <i aria-hidden="true" class="fa-solid fa-pen-to-square text-accent" />
              <h2 class="text-sm font-semibold">Project details</h2>
            </div>
            <label
              for="project-name"
              class="mt-5 block text-xs font-semibold uppercase tracking-wider text-muted"
            >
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
              @keydown="onProjectNameKeydown"
            />
            <p class="mt-3 text-xs leading-5 text-muted">
              Press Enter to continue to model selection.
            </p>

            <p
              v-if="error"
              class="mt-4 break-words rounded-md border border-rose-300/30 bg-rose-300/5 px-3 py-2.5 text-sm leading-6 text-rose-200"
              role="alert"
            >
              {{ error }}
            </p>

            <div class="mt-6 flex justify-end">
              <BaseButton
                data-testid="continue-to-model"
                type="button"
                variant="primary"
                :disabled="!canContinueToModel"
                @click="continueToModel"
              >
                Continue to model
                <i aria-hidden="true" class="fa-solid fa-arrow-right text-base" />
              </BaseButton>
            </div>
          </BaseCard>
        </div>
        <!-- Step 2: Model -->
        <div v-else-if="currentStep === 2" class="space-y-6">
          <div class="flex items-end justify-between gap-4">
            <div>
              <h2 class="text-xs font-semibold uppercase tracking-wider text-muted">
                Separation model
              </h2>
              <p class="mt-2 text-sm leading-6 text-muted">
                Pick the engine and model that fits your track. You can review before starting.
              </p>
            </div>
          </div>

          <div class="space-y-6" role="radiogroup" aria-label="Separation model">
            <section
              v-for="engine in SEPARATION_ENGINES"
              :key="engine.id"
              class="grid grid-cols-1 gap-4 border-t border-line pt-5 md:grid-cols-[11rem_minmax(0,1fr)]"
            >
              <div class="min-w-0">
                <p class="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
                  {{ engine.vendor }}
                </p>
                <h3 class="mt-1 text-lg font-semibold tracking-tight text-primary">
                  {{ engine.label }}
                </h3>
                <p class="mt-1 text-xs text-muted">
                  {{ modelsForEngine(engine.id).length }} models
                </p>
              </div>

              <div
                class="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12.5rem,14rem))]"
              >
                <button
                  v-for="model in modelsForEngine(engine.id)"
                  :key="model.value"
                  :data-testid="`model-card-${model.value}`"
                  :aria-checked="selectedModel === model.value"
                  :aria-label="`${model.label}. ${model.description}`"
                  :title="model.description"
                  :disabled="busy"
                  class="relative flex min-h-[8.5rem] flex-col rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                  :class="
                    selectedModel === model.value
                      ? 'border-accent/70 bg-accent/[0.06] shadow-[0_0_0_1px_rgba(95,224,207,0.15)]'
                      : 'border-line bg-panel hover:border-accent/35 hover:bg-panel-raised'
                  "
                  role="radio"
                  type="button"
                  @click="selectedModel = model.value"
                >
                  <div class="flex items-start justify-between gap-2">
                    <span
                      class="inline-flex size-9 items-center justify-center rounded-lg border border-line bg-panel-raised text-muted"
                      :class="selectedModel === model.value ? 'border-accent/30 text-accent' : ''"
                    >
                      <i aria-hidden="true" :class="model.icon" />
                    </span>
                    <span
                      v-if="model.badge"
                      class="rounded border border-line bg-canvas/60 px-1.5 py-0.5 text-[10px] font-medium text-muted"
                    >
                      {{ model.badge }}
                    </span>
                  </div>

                  <div class="mt-auto flex items-end justify-between gap-2 pt-6">
                    <span class="min-w-0">
                      <span class="block text-sm font-semibold leading-5 text-primary">
                        {{ model.shortLabel }}
                      </span>
                      <span class="mt-1 block text-[11px] text-muted">
                        {{ model.stems.length }} tracks
                      </span>
                    </span>
                    <span
                      class="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted"
                      :class="selectedModel === model.value ? 'bg-accent/10 text-accent' : ''"
                    >
                      <i
                        aria-hidden="true"
                        class="text-xs"
                        :class="
                          selectedModel === model.value
                            ? 'fa-solid fa-check'
                            : 'fa-solid fa-chevron-right'
                        "
                      />
                    </span>
                  </div>
                </button>
              </div>
            </section>
          </div>

          <BaseCard class="p-5" data-testid="model-details">
            <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div class="min-w-0">
                <p class="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
                  Selected model
                </p>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <h3 class="text-lg font-semibold tracking-tight">{{ modelDetails.label }}</h3>
                  <span class="rounded border border-line px-2 py-0.5 text-[10px] text-muted">
                    {{ selectedEngineLabel }} · {{ selectedEngineVendor }}
                  </span>
                  <span
                    v-if="modelDetails.experimental"
                    class="rounded border border-amber-300/30 px-2 py-0.5 text-[10px] text-amber-200"
                  >
                    Experimental
                  </span>
                </div>
                <p class="mt-2 text-sm leading-6 text-muted">{{ modelDetails.description }}</p>
              </div>
              <div class="shrink-0 text-sm text-muted">
                <p>{{ estimatedTimeLabel }}</p>
                <p class="mt-1">{{ estimatedTracks }} individual tracks</p>
              </div>
            </div>

            <div class="mt-4 flex flex-wrap gap-1.5">
              <span
                v-for="stem in modelDetails.stems"
                :key="stem"
                class="rounded border border-line bg-panel-raised px-2 py-1 text-[11px] text-muted"
              >
                {{ STEM_LABELS[stem] }}
              </span>
            </div>
            <p v-if="modelDetails.note" class="mt-4 text-xs leading-5 text-muted">
              {{ modelDetails.note }}
            </p>
          </BaseCard>

          <div class="flex flex-wrap items-center justify-between gap-3">
            <BaseButton type="button" variant="secondary" :disabled="busy" @click="goToStep(1)">
              <i aria-hidden="true" class="fa-solid fa-arrow-left text-base" />
              Back to source
            </BaseButton>
            <BaseButton
              data-testid="review-separation"
              type="button"
              variant="primary"
              :disabled="!canReview"
              @click="goToReview"
            >
              Review separation
              <i aria-hidden="true" class="fa-solid fa-arrow-right text-base" />
            </BaseButton>
          </div>
        </div>
        <!-- Step 3: Separate -->
        <div v-else class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <BaseCard class="p-5 sm:p-6">
            <div class="flex items-center gap-2">
              <i aria-hidden="true" class="fa-solid fa-clipboard-check text-accent" />
              <h2 class="text-sm font-semibold">Review</h2>
            </div>
            <p class="mt-2 text-sm leading-6 text-muted">
              Confirm the source and model, then start the separation.
            </p>

            <dl class="mt-5 space-y-4 text-sm">
              <div class="flex items-start justify-between gap-4 border-b border-line pb-4">
                <dt class="text-muted">Source file</dt>
                <dd class="min-w-0 text-right font-medium text-primary">
                  <span class="block break-all">{{
                    selectedFile?.name ?? "No file selected"
                  }}</span>
                  <span v-if="selectedFile" class="mt-1 block text-xs font-normal text-muted">
                    {{ (selectedFile.size / (1024 * 1024)).toFixed(1) }} MB
                  </span>
                </dd>
              </div>
              <div class="flex items-start justify-between gap-4 border-b border-line pb-4">
                <dt class="text-muted">Project name</dt>
                <dd class="break-words text-right font-medium text-primary">
                  {{ projectName || "Untitled project" }}
                </dd>
              </div>
              <div class="flex items-start justify-between gap-4 border-b border-line pb-4">
                <dt class="text-muted">Model</dt>
                <dd class="text-right">
                  <span class="block font-medium text-primary">{{ modelDetails.label }}</span>
                  <span class="mt-1 block text-xs text-muted"
                    >{{ selectedEngineLabel }} · {{ selectedEngineVendor }}</span
                  >
                </dd>
              </div>
              <div class="flex items-start justify-between gap-4">
                <dt class="text-muted">Output</dt>
                <dd class="text-right text-xs text-muted">
                  <span class="block">{{ estimatedTimeLabel }}</span>
                  <span class="mt-1 block">{{ estimatedTracks }} individual tracks</span>
                </dd>
              </div>
            </dl>

            <div class="mt-5 flex flex-wrap gap-1.5">
              <span
                v-for="stem in modelDetails.stems"
                :key="stem"
                class="rounded border border-line bg-panel-raised px-2 py-1 text-[11px] text-muted"
              >
                {{ STEM_LABELS[stem] }}
              </span>
            </div>

            <p
              v-if="error"
              class="mt-5 break-words rounded-md border border-rose-300/30 bg-rose-300/5 px-3 py-2.5 text-sm leading-6 text-rose-200"
              role="alert"
            >
              {{ error }}
            </p>

            <div class="mt-6 flex flex-wrap items-center justify-between gap-3">
              <BaseButton type="button" variant="secondary" :disabled="busy" @click="goToStep(2)">
                <i aria-hidden="true" class="fa-solid fa-arrow-left text-base" />
                Back to model
              </BaseButton>
              <BaseButton
                data-testid="start-separation"
                class="min-w-[13rem]"
                :disabled="busy || !selectedFile"
                type="submit"
                variant="primary"
              >
                <i
                  v-if="!busy"
                  aria-hidden="true"
                  class="fa-solid fa-wand-magic-sparkles text-base"
                />
                <i
                  v-else
                  aria-hidden="true"
                  class="fa-solid fa-circle-notch animate-spin text-base"
                />
                {{
                  busy
                    ? "Working..."
                    : projectId
                      ? "Retry separation"
                      : stage === "error"
                        ? "Retry this step"
                        : "Upload and separate"
                }}
              </BaseButton>
            </div>
          </BaseCard>

          <section
            v-if="hasJobState"
            aria-live="polite"
            class="rounded-xl border border-line bg-panel p-5 sm:p-6"
          >
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex items-center gap-2">
                <i aria-hidden="true" class="fa-solid fa-signal text-accent" />
                <h2 class="text-sm font-semibold">Job status</h2>
              </div>
              <StatusBadge :status="badgeStatus" :label="badgeLabel" />
            </div>
            <p v-if="job" class="mt-3 text-xs text-muted">Job status: {{ jobStatusLabel }}</p>
            <p class="mt-3 break-words text-sm leading-6 text-muted">{{ stageMessage }}</p>
            <p
              v-if="stage === 'failed' && job?.errorMessage"
              class="mt-2 break-words text-sm text-rose-200"
            >
              {{ job.errorMessage }}
            </p>
            <div class="mt-4 flex flex-wrap items-center gap-2">
              <BaseButton
                v-if="stage === 'poll_error' && job"
                :disabled="busy"
                type="button"
                variant="secondary"
                @click="retryStatusCheck"
              >
                <i aria-hidden="true" class="fa-solid fa-rotate-right" />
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

          <BaseCard v-else class="p-5 sm:p-6">
            <div class="flex items-center gap-2">
              <i aria-hidden="true" class="fa-solid fa-circle-info text-accent" />
              <h2 class="text-sm font-semibold">What happens next</h2>
            </div>
            <p class="mt-3 text-sm leading-6 text-muted">
              Your source is not uploaded until you start the separation. After the API reports
              success, you will be taken to the project workspace.
            </p>
          </BaseCard>
        </div>
      </form>
    </div>
  </div>
</template>
