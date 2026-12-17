<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import StatusBadge from "../components/ui/StatusBadge.vue";
import { authState, logout } from "../services/auth";

const router = useRouter();
const signingOut = ref(false);

async function signOut() {
  if (signingOut.value) return;
  signingOut.value = true;
  try {
    await logout();
    await router.replace({ name: "login" });
  } catch {
    await router.replace({ name: "login", query: { notice: "logout-failed" } });
  } finally {
    signingOut.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen bg-canvas text-primary">
    <div class="mx-auto flex min-h-screen max-w-screen-2xl">
      <aside class="hidden w-64 shrink-0 flex-col border-r border-line bg-panel/70 px-4 py-6 md:flex">
        <RouterLink
          aria-label="Stem VS Studio home"
          class="flex items-center gap-3 rounded-lg text-primary no-underline"
          :to="{ name: 'library' }"
        >
          <span aria-hidden="true" class="flex size-10 items-center justify-center rounded-xl bg-accent font-bold text-canvas">SV</span>
          <span class="font-semibold tracking-tight">Stem VS Studio</span>
        </RouterLink>

        <nav aria-label="Primary navigation" class="mt-10 space-y-2">
          <RouterLink
            aria-current="page"
            class="flex min-h-11 items-center gap-3 rounded-lg bg-panel-raised px-3 text-sm font-medium text-primary no-underline"
            :to="{ name: 'library' }"
          >
            Library
          </RouterLink>
          <a
            class="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted no-underline transition-colors hover:bg-panel-raised hover:text-primary"
            href="#separation"
          >
            How it works
          </a>
        </nav>

        <div class="mt-auto rounded-2xl border border-line bg-panel p-4">
          <p class="text-xs font-semibold uppercase tracking-widest text-accent">Built for stems</p>
          <p class="mt-2 text-sm leading-6 text-muted">A focused space to separate a song and listen to each part.</p>
        </div>
      </aside>

      <div class="flex min-w-0 flex-1 flex-col">
        <header class="border-b border-line px-5 py-4 sm:px-8">
          <div class="flex items-center justify-between md:hidden">
            <RouterLink class="flex items-center gap-2.5 text-sm font-semibold text-primary no-underline" :to="{ name: 'library' }">
              <span aria-hidden="true" class="flex size-8 items-center justify-center rounded-lg bg-accent text-xs font-bold text-canvas">SV</span>
              Stem VS Studio
            </RouterLink>
            <StatusBadge label="Signed in" status="succeeded" />
          </div>
          <nav aria-label="Mobile navigation" class="mt-4 flex gap-2 md:hidden">
            <RouterLink aria-current="page" class="rounded-lg bg-panel-raised px-3 py-2 text-sm font-medium text-primary no-underline" :to="{ name: 'library' }">
              Library
            </RouterLink>
            <a class="rounded-lg px-3 py-2 text-sm font-medium text-muted no-underline hover:bg-panel-raised hover:text-primary" href="#separation">
              How it works
            </a>
            <BaseButton class="ml-auto" :disabled="signingOut" type="button" variant="ghost" @click="signOut">
              {{ signingOut ? "Signing out..." : "Sign out" }}
            </BaseButton>
          </nav>
          <div class="hidden items-center justify-between md:flex">
            <p class="text-sm text-muted">Your audio workspace</p>
            <div class="flex items-center gap-4">
              <span class="max-w-56 truncate text-sm text-muted">{{ authState.user?.email }}</span>
              <StatusBadge label="Signed in" status="succeeded" />
              <BaseButton :disabled="signingOut" type="button" variant="ghost" @click="signOut">
                {{ signingOut ? "Signing out..." : "Sign out" }}
              </BaseButton>
            </div>
          </div>
        </header>

        <main id="library" class="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8 sm:py-14">
          <section aria-labelledby="page-title" class="flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
            <div class="max-w-3xl">
              <p class="text-xs font-semibold uppercase tracking-widest text-accent">Your library</p>
              <h1 id="page-title" class="mt-4 text-3xl font-semibold leading-tight tracking-tight sm:text-4xl xl:text-5xl">
                Make space for every part of your sound.
              </h1>
              <p class="mt-4 max-w-2xl text-base leading-7 text-muted sm:text-lg">
                Separate a song with Spleeter, then focus on the stems that matter to your next session.
              </p>
            </div>
            <div class="shrink-0">
              <BaseButton aria-describedby="upload-availability" disabled variant="primary">
                Start a separation
              </BaseButton>
              <p id="upload-availability" class="mt-2 text-xs text-muted">Upload flow is coming next.</p>
            </div>
          </section>

          <BaseCard class="mt-10 px-6 py-10 sm:px-10 sm:py-14">
            <div class="mx-auto flex max-w-xl flex-col items-center text-center">
              <h2 class="text-xl font-semibold tracking-tight sm:text-2xl">Your studio is ready for its first song</h2>
              <p class="mt-3 text-sm leading-6 text-muted sm:text-base">
                When a separation is ready, its source and available stems will appear here.
              </p>
            </div>
          </BaseCard>

          <section id="separation" aria-labelledby="steps-title" class="mt-12">
            <div class="mb-5">
              <p class="text-xs font-semibold uppercase tracking-widest text-muted">A simple workflow</p>
              <h2 id="steps-title" class="mt-2 text-xl font-semibold tracking-tight">From one song to separate stems</h2>
            </div>
            <div class="grid gap-4 sm:grid-cols-3">
              <BaseCard class="p-5">
                <p class="text-xs font-semibold uppercase tracking-widest text-accent">01 / Upload</p>
                <h3 class="mt-4 font-semibold">Choose a song</h3>
                <p class="mt-2 text-sm leading-6 text-muted">Start with an audio file from your library.</p>
              </BaseCard>
              <BaseCard class="p-5">
                <p class="text-xs font-semibold uppercase tracking-widest text-accent">02 / Separate</p>
                <h3 class="mt-4 font-semibold">Let Spleeter work</h3>
                <p class="mt-2 text-sm leading-6 text-muted">Create 2, 4, or 5 stems from the original mix.</p>
              </BaseCard>
              <BaseCard class="p-5">
                <p class="text-xs font-semibold uppercase tracking-widest text-accent">03 / Listen</p>
                <h3 class="mt-4 font-semibold">Focus on each part</h3>
                <p class="mt-2 text-sm leading-6 text-muted">Audition and download the tracks you need.</p>
              </BaseCard>
            </div>
          </section>
        </main>
      </div>
    </div>
  </div>
</template>
