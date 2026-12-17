<script setup lang="ts">
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
</script>

<template>
  <main class="grid min-h-screen place-items-center bg-canvas px-5 py-10 text-primary sm:px-8">
    <div class="w-full max-w-2xl">
      <RouterLink class="text-sm font-medium text-accent underline-offset-4 hover:underline" :to="{ name: 'library' }">
        Back to library
      </RouterLink>
      <BaseCard class="mt-6 p-6 sm:p-9">
        <StatusBadge label="Upload flow in progress" status="idle" />
        <h1 class="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">Separate a song into stems</h1>
        <p class="mt-4 max-w-xl text-sm leading-6 text-muted">
          The upload and Spleeter job flow is the next implementation milestone. No files are uploaded from this preview screen.
        </p>
        <BaseButton class="mt-7" :to="'/library'" variant="secondary">Return to library</BaseButton>
      </BaseCard>
    </div>
  </main>
</template>
