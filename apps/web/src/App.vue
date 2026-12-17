<template>
  <div class="min-h-screen bg-canvas text-primary">
    <div class="mx-auto flex min-h-screen max-w-screen-2xl">
      <aside class="hidden w-64 shrink-0 flex-col border-r border-line bg-panel/70 px-4 py-6 md:flex">
        <a
          aria-label="Stem VS Studio home"
          class="flex items-center gap-3 rounded-lg text-primary no-underline"
          href="#library"
        >
          <span aria-hidden="true" class="flex size-10 items-center justify-center rounded-xl bg-accent font-bold text-canvas">
            SV
          </span>
          <span class="font-semibold tracking-tight">Stem VS Studio</span>
        </a>

        <nav aria-label="Primary navigation" class="mt-10 space-y-2">
          <a
            aria-current="page"
            class="flex min-h-11 items-center gap-3 rounded-lg bg-panel-raised px-3 text-sm font-medium text-primary no-underline"
            href="#library"
          >
            <svg aria-hidden="true" class="size-4 text-accent" fill="none" viewBox="0 0 24 24">
              <path d="M4 5.75A1.75 1.75 0 0 1 5.75 4h12.5A1.75 1.75 0 0 1 20 5.75v12.5A1.75 1.75 0 0 1 18.25 20H5.75A1.75 1.75 0 0 1 4 18.25V5.75Z" stroke="currentColor" stroke-width="1.5" />
              <path d="M8 8h8M8 12h8M8 16h4" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" />
            </svg>
            Library
          </a>
          <a
            class="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted no-underline transition-colors hover:bg-panel-raised hover:text-primary"
            href="#separation"
          >
            <svg aria-hidden="true" class="size-4" fill="none" viewBox="0 0 24 24">
              <path d="M12 4v16M4 12h16M6.34 6.34l11.32 11.32m0-11.32L6.34 17.66" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" />
            </svg>
            How it works
          </a>
        </nav>

        <div class="mt-auto rounded-2xl border border-line bg-panel p-4">
          <p class="text-xs font-semibold uppercase tracking-widest text-accent">Built for stems</p>
          <p class="mt-2 text-sm leading-6 text-muted">
            A focused space to separate a song and listen to each part.
          </p>
        </div>
      </aside>

      <div class="flex min-w-0 flex-1 flex-col">
        <header class="border-b border-line px-5 py-4 sm:px-8">
          <div class="flex items-center justify-between md:hidden">
            <a class="flex items-center gap-2.5 text-sm font-semibold text-primary no-underline" href="#library">
              <span aria-hidden="true" class="flex size-8 items-center justify-center rounded-lg bg-accent text-xs font-bold text-canvas">
                SV
              </span>
              Stem VS Studio
            </a>
            <StatusBadge label="Preview" status="idle" />
          </div>

          <nav aria-label="Mobile navigation" class="mt-4 flex gap-2 md:hidden">
            <a
              aria-current="page"
              class="rounded-lg bg-panel-raised px-3 py-2 text-sm font-medium text-primary no-underline"
              href="#library"
            >
              Library
            </a>
            <a
              class="rounded-lg px-3 py-2 text-sm font-medium text-muted no-underline hover:bg-panel-raised hover:text-primary"
              href="#separation"
            >
              How it works
            </a>
          </nav>

          <div class="hidden items-center justify-between md:flex">
            <p class="text-sm text-muted">Your audio workspace</p>
            <StatusBadge label="Foundation preview" status="idle" />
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
                <svg aria-hidden="true" class="size-4" fill="none" viewBox="0 0 24 24">
                  <path d="M12 5v14m-7-7h14" stroke="currentColor" stroke-linecap="round" stroke-width="1.75" />
                </svg>
              </BaseButton>
              <p id="upload-availability" class="mt-2 text-xs text-muted">Upload flow is coming next.</p>
            </div>
          </section>

          <BaseCard class="mt-10 px-6 py-10 sm:px-10 sm:py-14">
            <div class="mx-auto flex max-w-xl flex-col items-center text-center">
              <span aria-hidden="true" class="flex size-14 items-center justify-center rounded-2xl border border-line bg-panel-raised text-accent">
                <svg class="size-7" fill="none" viewBox="0 0 24 24">
                  <path d="M4 12h2l2-6 4 12 3-9 2 3h3" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" />
                </svg>
              </span>
              <h2 class="mt-5 text-xl font-semibold tracking-tight sm:text-2xl">Your studio is ready for its first song</h2>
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

        <footer class="flex flex-col gap-2 border-t border-line px-5 py-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>Stem VS Studio</span>
          <span>Audio-first workspace</span>
        </footer>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import BaseButton from "./components/ui/BaseButton.vue";
import BaseCard from "./components/ui/BaseCard.vue";
import StatusBadge from "./components/ui/StatusBadge.vue";
</script>
