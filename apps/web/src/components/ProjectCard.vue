<script setup lang="ts">
import BaseCard from "./ui/BaseCard.vue";
import StatusBadge from "./ui/StatusBadge.vue";
import type { ProjectSummary } from "../services/projects";

defineProps<{
  project: ProjectSummary;
}>();

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : dateFormatter.format(date);
}
</script>

<template>
  <BaseCard class="h-full transition-colors hover:border-accent/50">
    <RouterLink
      class="block h-full rounded-2xl p-4 text-primary no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:p-5"
      :to="{ name: 'project', params: { projectId: project.id } }"
    >
      <div class="flex items-start justify-between gap-3">
        <h3 class="min-w-0 truncate font-semibold tracking-tight">{{ project.name }}</h3>
        <StatusBadge :status="project.status" />
      </div>
      <p class="mt-4 text-xs leading-5 text-muted">Updated {{ formatDate(project.updatedAt) }}</p>
      <p class="mt-1 text-xs leading-5 text-muted">Created {{ formatDate(project.createdAt) }}</p>
    </RouterLink>
  </BaseCard>
</template>
