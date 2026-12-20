<script setup lang="ts">
type Status =
  "idle" | "queued" | "running" | "succeeded" | "failed" | "draft" | "processing" | "ready";

const props = withDefaults(
  defineProps<{
    status: Status;
    label?: string;
  }>(),
  {
    label: undefined,
  }
);

const statusLabels: Record<Status, string> = {
  idle: "Not started",
  queued: "Queued",
  running: "Processing",
  succeeded: "Ready",
  failed: "Failed",
  draft: "Draft",
  processing: "Processing",
  ready: "Ready",
};

const statusClasses: Record<Status, string> = {
  idle: "border-line bg-panel-raised text-muted",
  queued: "border-accent/30 bg-accent/10 text-accent",
  running: "border-sky-300/30 bg-sky-300/10 text-sky-200",
  succeeded: "border-emerald-300/30 bg-emerald-300/10 text-emerald-200",
  failed: "border-rose-300/30 bg-rose-300/10 text-rose-200",
  draft: "border-line bg-panel-raised text-muted",
  processing: "border-sky-300/30 bg-sky-300/10 text-sky-200",
  ready: "border-emerald-300/30 bg-emerald-300/10 text-emerald-200",
};
</script>

<template>
  <span
    class="inline-flex min-h-7 items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium"
    :class="statusClasses[props.status]"
    role="status"
  >
    <span aria-hidden="true" class="size-1.5 rounded-full bg-current" />
    {{ props.label ?? statusLabels[props.status] }}
  </span>
</template>
