<script setup lang="ts">
import BaseCard from "./ui/BaseCard.vue";

defineProps<{
  title: string;
  description: string;
}>();
</script>

<template>
  <main class="grid min-h-screen place-items-center bg-canvas px-5 py-10 sm:px-8">
    <div class="w-full max-w-md">
      <RouterLink class="inline-flex items-center gap-3 text-primary no-underline" to="/login">
        <span
          aria-hidden="true"
          class="flex size-10 items-center justify-center rounded-xl bg-accent font-bold text-canvas"
        >
          SV
        </span>
        <span class="font-semibold tracking-tight">Stem VS Studio</span>
      </RouterLink>

      <BaseCard class="mt-8 p-6 sm:p-8">
        <p class="text-xs font-semibold uppercase tracking-widest text-accent">Account</p>
        <h1 class="mt-3 text-2xl font-semibold tracking-tight text-primary">{{ title }}</h1>
        <p class="mt-2 text-sm leading-6 text-muted">{{ description }}</p>
        <div class="mt-7">
          <slot />
        </div>
        <div v-if="$slots.footer" class="mt-6 border-t border-line pt-5 text-sm text-muted">
          <slot name="footer" />
        </div>
      </BaseCard>

      <p class="mt-6 text-center text-xs text-muted">
        Your audio workspace, kept private to your account.
      </p>
    </div>
  </main>
</template>
