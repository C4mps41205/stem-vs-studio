<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import SkeletonBlock from "../components/ui/SkeletonBlock.vue";
import { errorMessage } from "../services/api";
import {
  isLogsAccessRestricted,
  isLogsViewerDisabled,
  listLogs,
  type LogEntry,
  type LogLevel,
  type LogSource,
} from "../services/logs";

defineOptions({ name: "LogsView" });

const props = withDefaults(defineProps<{ refreshIntervalMs?: number }>(), {
  refreshIntervalMs: 3_000,
});

const LOG_LIMIT = 200;

const entries = ref<LogEntry[]>([]);
const status = ref<"idle" | "loading" | "ready" | "error">("idle");
const error = ref("");
const viewerDisabled = ref(false);
const accessRestricted = ref(false);
const refreshing = ref(false);
const autoRefresh = ref(true);
const lastUpdated = ref<Date | null>(null);
const levelFilter = ref<"all" | LogLevel>("all");
const sourceFilter = ref<"all" | LogSource>("all");
const search = ref("");

let timer: ReturnType<typeof setInterval> | null = null;
let controller: AbortController | null = null;
let requestVersion = 0;

const levelOptions: Array<{ value: "all" | LogLevel; label: string }> = [
  { value: "all", label: "All levels" },
  { value: "error", label: "Error" },
  { value: "warn", label: "Warn" },
  { value: "info", label: "Info" },
  { value: "debug", label: "Debug" },
];

const sourceOptions: Array<{ value: "all" | LogSource; label: string }> = [
  { value: "all", label: "All sources" },
  { value: "api", label: "API" },
  { value: "web", label: "Web" },
];

const levelClasses: Record<LogLevel, string> = {
  error: "border-rose-300/30 bg-rose-300/10 text-rose-200",
  warn: "border-amber-300/30 bg-amber-300/10 text-amber-200",
  info: "border-sky-300/30 bg-sky-300/10 text-sky-200",
  debug: "border-line bg-panel-raised text-muted",
};

const sourceClasses: Record<LogSource, string> = {
  api: "border-violet-300/30 bg-violet-300/10 text-violet-200",
  web: "border-accent/30 bg-accent/10 text-accent",
};

const visibleEntries = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  if (!query) return entries.value;
  return entries.value.filter((entry) => entry.message.toLocaleLowerCase().includes(query));
});

const initialLoading = computed(
  () => (status.value === "idle" || status.value === "loading") && entries.value.length === 0
);

const filtersActive = computed(
  () => levelFilter.value !== "all" || sourceFilter.value !== "all" || search.value.trim() !== ""
);

const refreshStatus = computed(() => {
  if (status.value === "loading") return "Loading logs";
  if (refreshing.value) return "Refreshing logs";
  if (status.value === "error") {
    if (viewerDisabled.value) return "Logs viewer is disabled";
    if (accessRestricted.value) return "Logs are restricted to authorized accounts";
    return "Could not refresh logs";
  }
  if (lastUpdated.value) {
    const mode = autoRefresh.value ? "Auto-refresh on" : "Auto-refresh off";
    return `${mode}; last updated ${lastUpdated.value.toLocaleTimeString("en")}`;
  }
  return autoRefresh.value ? "Auto-refresh on" : "Auto-refresh off";
});

function formatTimestamp(timestamp: string): string {
  return new Date(timestamp).toLocaleString("en");
}

function formatContext(context: Record<string, unknown>): string {
  try {
    return JSON.stringify(context, null, 2);
  } catch {
    return "[unserializable context]";
  }
}

async function load(): Promise<void> {
  controller?.abort();
  const activeController = new AbortController();
  controller = activeController;
  const version = ++requestVersion;

  refreshing.value = true;
  // Keep an existing error/disabled panel stable while a retry is in flight.
  if (entries.value.length === 0 && status.value !== "error") status.value = "loading";

  try {
    const next = await listLogs(
      {
        ...(levelFilter.value === "all" ? {} : { level: levelFilter.value }),
        ...(sourceFilter.value === "all" ? {} : { source: sourceFilter.value }),
        limit: LOG_LIMIT,
      },
      activeController.signal
    );
    if (version !== requestVersion) return;
    entries.value = next;
    status.value = "ready";
    error.value = "";
    viewerDisabled.value = false;
    accessRestricted.value = false;
    lastUpdated.value = new Date();
  } catch (caught) {
    if (version !== requestVersion || activeController.signal.aborted) return;
    status.value = "error";
    viewerDisabled.value = isLogsViewerDisabled(caught);
    accessRestricted.value = isLogsAccessRestricted(caught);
    error.value = viewerDisabled.value
      ? "The system logs viewer is disabled in this environment."
      : accessRestricted.value
        ? "Logs are restricted to authorized accounts."
        : errorMessage(caught, "Unable to load system logs.");
  } finally {
    if (version === requestVersion) refreshing.value = false;
  }
}

function stopPolling(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

function startPolling(): void {
  stopPolling();
  if (!autoRefresh.value) return;
  timer = setInterval(() => {
    if (document.hidden) return;
    void load();
  }, props.refreshIntervalMs);
}

function handleVisibilityChange(): void {
  if (!document.hidden && autoRefresh.value) void load();
}

watch([autoRefresh, () => props.refreshIntervalMs], startPolling);

watch([levelFilter, sourceFilter], () => {
  void load();
});

onMounted(() => {
  document.addEventListener("visibilitychange", handleVisibilityChange);
  void load();
  startPolling();
});

onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  stopPolling();
  controller?.abort();
  requestVersion += 1;
});
</script>

<template>
  <div class="flex min-h-full flex-col">
    <div class="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-8 sm:py-8">
      <section
        aria-labelledby="logs-title"
        class="rounded-3xl border border-line bg-panel p-5 shadow-xl shadow-black/10 sm:p-8"
      >
        <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-accent">Diagnostics</p>
            <h1
              id="logs-title"
              class="mt-2 flex items-center gap-3 text-2xl font-semibold tracking-tight sm:text-3xl"
            >
              <i aria-hidden="true" class="fa-solid fa-terminal text-accent" />
              System logs
            </h1>
          </div>
          <p class="max-w-xl text-sm leading-6 text-muted">
            Application events from the browser front end and the Node API. Source and level filters
            are applied by the API; search narrows the entries already loaded.
          </p>
        </div>

        <div
          class="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-[10rem_10rem_minmax(12rem,1fr)_auto_auto] xl:items-end"
        >
          <label class="grid gap-2 text-sm font-medium text-primary" for="log-source">
            <span>Source</span>
            <select
              id="log-source"
              v-model="sourceFilter"
              class="min-h-11 rounded-lg border border-line bg-canvas px-3 text-sm text-primary focus:border-accent"
            >
              <option v-for="option in sourceOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>

          <label class="grid gap-2 text-sm font-medium text-primary" for="log-level">
            <span>Minimum level</span>
            <select
              id="log-level"
              v-model="levelFilter"
              class="min-h-11 rounded-lg border border-line bg-canvas px-3 text-sm text-primary focus:border-accent"
            >
              <option v-for="option in levelOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>

          <BaseInput
            id="log-search"
            v-model="search"
            label="Search messages"
            placeholder="Search loaded logs"
            type="search"
          />

          <label
            class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line bg-canvas px-3 text-sm font-medium text-primary"
          >
            <input v-model="autoRefresh" class="size-4 accent-accent" type="checkbox" />
            <span>Auto-refresh</span>
          </label>

          <BaseButton :disabled="refreshing" type="button" variant="secondary" @click="load()">
            <i
              aria-hidden="true"
              class="fa-solid fa-rotate"
              :class="refreshing ? 'animate-spin' : ''"
            />
            Refresh
          </BaseButton>
        </div>

        <p aria-live="polite" class="mt-3 min-h-5 text-xs text-muted">{{ refreshStatus }}</p>
      </section>

      <section aria-labelledby="log-entries-title" class="mt-6">
        <h2 id="log-entries-title" class="sr-only">Log entries</h2>

        <div v-if="initialLoading" aria-busy="true" aria-live="polite" class="space-y-2">
          <span class="sr-only">Loading logs</span>
          <div v-for="index in 4" :key="index" class="rounded-2xl border border-line bg-panel p-4">
            <div class="flex flex-wrap items-center gap-2">
              <SkeletonBlock class="h-4 w-40" />
              <SkeletonBlock class="h-6 w-16 rounded-full" />
              <SkeletonBlock class="h-6 w-16 rounded-full" />
            </div>
            <SkeletonBlock class="mt-3 h-4 w-3/4" />
          </div>
        </div>

        <div
          v-else-if="status === 'error' && viewerDisabled"
          class="state-in rounded-2xl border border-line bg-panel p-6 sm:p-8"
          role="status"
        >
          <span
            aria-hidden="true"
            class="flex size-12 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent"
          >
            <i class="fa-solid fa-terminal text-xl" />
          </span>
          <h2 class="mt-4 text-lg font-semibold tracking-tight">Logs viewer disabled</h2>
          <p class="mt-2 max-w-xl text-sm leading-6 text-muted">
            The API has the system logs viewer turned off in this environment. Enable it on the
            server to inspect front-end and API events here.
          </p>
        </div>

        <div
          v-else-if="status === 'error' && accessRestricted"
          class="state-in rounded-2xl border border-line bg-panel p-6 sm:p-8"
          role="status"
        >
          <span
            aria-hidden="true"
            class="flex size-12 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent"
          >
            <i class="fa-solid fa-lock text-xl" />
          </span>
          <h2 class="mt-4 text-lg font-semibold tracking-tight">
            Logs are restricted to authorized accounts
          </h2>
          <p class="mt-2 max-w-xl text-sm leading-6 text-muted">
            Your account is signed in but is not on the allowlist for the system logs viewer. Ask a
            maintainer to add your email if you need access.
          </p>
        </div>

        <div
          v-else-if="status === 'error'"
          class="state-in rounded-2xl border border-line bg-panel p-6 sm:p-8"
        >
          <p class="text-xs font-semibold uppercase tracking-widest text-rose-200">
            Could not load logs
          </p>
          <p class="mt-3 text-sm leading-6 text-muted" role="alert">{{ error }}</p>
          <BaseButton class="mt-5" type="button" variant="secondary" @click="load()"
            >Try again</BaseButton
          >
        </div>

        <div
          v-else-if="entries.length === 0"
          class="state-in rounded-2xl border border-line bg-panel p-6 sm:p-8"
        >
          <span
            aria-hidden="true"
            class="flex size-12 items-center justify-center rounded-xl border border-line bg-panel-raised text-accent"
          >
            <i class="fa-solid fa-wave-square text-xl" />
          </span>
          <h2 class="mt-4 text-lg font-semibold tracking-tight">No logs yet</h2>
          <p class="mt-2 max-w-xl text-sm leading-6 text-muted">
            {{
              filtersActive
                ? "No entries match the current filters."
                : "Front-end and API events will appear here as they are recorded."
            }}
          </p>
        </div>

        <template v-else>
          <p v-if="visibleEntries.length === 0" class="state-in text-sm text-muted" role="status">
            No loaded entries match your search.
          </p>
          <ol v-else class="space-y-2">
            <li
              v-for="entry in visibleEntries"
              :key="entry.id"
              class="stagger-item rounded-2xl border border-line bg-panel p-4"
            >
              <div class="flex flex-wrap items-center gap-2">
                <time :datetime="entry.timestamp" class="font-mono text-xs text-muted">
                  {{ formatTimestamp(entry.timestamp) }}
                </time>
                <span
                  class="inline-flex min-h-6 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
                  :class="levelClasses[entry.level]"
                >
                  {{ entry.level }}
                </span>
                <span
                  class="inline-flex min-h-6 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
                  :class="sourceClasses[entry.source]"
                >
                  {{ entry.source === "api" ? "API" : "Web" }}
                </span>
              </div>

              <p
                class="mt-2 whitespace-pre-wrap break-words font-mono text-sm leading-6 text-primary"
              >
                {{ entry.message }}
              </p>

              <details v-if="entry.context" class="mt-2">
                <summary class="cursor-pointer text-xs font-medium text-muted hover:text-primary">
                  Context
                </summary>
                <pre
                  class="mt-2 max-h-72 overflow-auto rounded-lg border border-line bg-canvas p-3 text-xs text-muted"
                  >{{ formatContext(entry.context) }}</pre>
              </details>
            </li>
          </ol>
        </template>
      </section>
    </div>
  </div>
</template>
