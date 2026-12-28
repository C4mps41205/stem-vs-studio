<script setup lang="ts">
import BaseCard from "./ui/BaseCard.vue";

defineProps<{
  title: string;
  description: string;
}>();
</script>

<template>
  <main class="relative min-h-dvh bg-canvas">
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 overflow-hidden"
      style="
        background:
          radial-gradient(ellipse at top, rgba(95, 224, 207, 0.1), transparent 55%),
          radial-gradient(ellipse at bottom left, rgba(95, 224, 207, 0.06), transparent 45%);
      "
    />

    <div
      class="relative mx-auto grid min-h-dvh w-full max-w-7xl gap-10 px-5 py-8 sm:px-8 lg:grid-cols-[minmax(0,35fr)_minmax(0,65fr)] lg:gap-14 lg:py-10"
    >
      <aside class="hidden lg:flex lg:flex-col lg:gap-6" aria-label="Stem VS Studio highlights">
        <div class="relative flex-1 overflow-hidden rounded-2xl border border-line bg-panel">
          <svg
            aria-hidden="true"
            class="absolute inset-0 h-full w-full"
            fill="none"
            preserveAspectRatio="xMidYMid slice"
            viewBox="0 0 520 760"
          >
            <defs>
              <linearGradient id="auth-media-bg" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0" stop-color="#132230" />
                <stop offset="0.55" stop-color="#0d1620" />
                <stop offset="1" stop-color="#0a0f16" />
              </linearGradient>
              <radialGradient id="auth-media-glow" cx="0.32" cy="0.28" r="0.75">
                <stop offset="0" stop-color="#5fe0cf" stop-opacity="0.35" />
                <stop offset="0.5" stop-color="#5fe0cf" stop-opacity="0.08" />
                <stop offset="1" stop-color="#5fe0cf" stop-opacity="0" />
              </radialGradient>
              <linearGradient id="auth-media-ring" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0" stop-color="#5fe0cf" stop-opacity="0.6" />
                <stop offset="1" stop-color="#5fe0cf" stop-opacity="0.04" />
              </linearGradient>
              <linearGradient id="auth-media-wave" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stop-color="#91f1e4" />
                <stop offset="1" stop-color="#5fe0cf" stop-opacity="0.1" />
              </linearGradient>
            </defs>

            <rect width="520" height="760" fill="url(#auth-media-bg)" />
            <rect width="520" height="760" fill="url(#auth-media-glow)" />

            <g stroke="url(#auth-media-ring)" stroke-width="1.5">
              <circle cx="260" cy="330" r="74" />
              <circle cx="260" cy="330" r="112" />
              <circle cx="260" cy="330" r="150" stroke-dasharray="3 9" />
              <circle cx="260" cy="330" r="188" />
            </g>

            <circle cx="260" cy="330" r="52" fill="#5fe0cf" />
            <path d="M253 316 L276 330 L253 344 Z" fill="#0a0f16" />

            <circle cx="90" cy="140" fill="#5fe0cf" fill-opacity="0.4" r="2.5" />
            <circle cx="432" cy="214" fill="#5fe0cf" fill-opacity="0.3" r="4" />
            <circle cx="128" cy="486" fill="#5fe0cf" fill-opacity="0.35" r="2" />
            <circle cx="398" cy="452" fill="#5fe0cf" fill-opacity="0.25" r="3" />

            <g fill="url(#auth-media-wave)">
              <rect height="36" rx="3" width="6" x="44" y="604" />
              <rect height="72" rx="3" width="6" x="62" y="568" />
              <rect height="52" rx="3" width="6" x="80" y="588" />
              <rect height="108" rx="3" width="6" x="98" y="532" />
              <rect height="84" rx="3" width="6" x="116" y="556" />
              <rect height="48" rx="3" width="6" x="134" y="592" />
              <rect height="132" rx="3" width="6" x="152" y="508" />
              <rect height="96" rx="3" width="6" x="170" y="544" />
              <rect height="60" rx="3" width="6" x="188" y="580" />
              <rect height="144" rx="3" width="6" x="206" y="496" />
              <rect height="112" rx="3" width="6" x="224" y="528" />
              <rect height="68" rx="3" width="6" x="242" y="572" />
              <rect height="40" rx="3" width="6" x="260" y="600" />
              <rect height="120" rx="3" width="6" x="278" y="520" />
              <rect height="88" rx="3" width="6" x="296" y="552" />
              <rect height="56" rx="3" width="6" x="314" y="584" />
              <rect height="100" rx="3" width="6" x="332" y="540" />
              <rect height="64" rx="3" width="6" x="350" y="576" />
              <rect height="136" rx="3" width="6" x="368" y="504" />
              <rect height="80" rx="3" width="6" x="386" y="560" />
              <rect height="44" rx="3" width="6" x="404" y="596" />
              <rect height="92" rx="3" width="6" x="422" y="548" />
              <rect height="56" rx="3" width="6" x="440" y="584" />
              <rect height="28" rx="3" width="6" x="458" y="612" />
            </g>
          </svg>

          <div
            class="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-linear-to-t from-canvas/90 to-transparent px-5 pb-5 pt-16"
          >
            <span aria-hidden="true" class="size-1.5 rounded-full bg-accent" />
            <p class="text-xs font-medium uppercase tracking-[0.2em] text-muted">
              Every stem, in its own lane
            </p>
          </div>
        </div>

        <figure class="rounded-2xl border border-line/80 bg-panel/60 p-5">
          <blockquote class="text-sm leading-6 text-muted">
            “Music can change the world. When you hear the right rhythm, every instrument speaks its
            own truth. Being able to hear and separate every piece of a song is pure magic for
            anyone who lives for sound.”
          </blockquote>
          <figcaption class="mt-4">
            <p class="text-sm font-semibold text-primary">Bob Marley</p>
            <p class="text-xs text-muted">Reggae legend &amp; musical pioneer</p>
          </figcaption>
        </figure>
      </aside>

      <section class="flex flex-col justify-center">
        <div class="mx-auto w-full max-w-md">
          <div class="flex justify-center">
            <RouterLink
              class="inline-flex items-center gap-3 text-primary no-underline"
              to="/login"
            >
              <span
                aria-hidden="true"
                class="flex size-10 items-center justify-center rounded-xl bg-accent font-bold text-canvas"
              >
                SV
              </span>
              <span class="font-semibold tracking-tight">Stem VS Studio</span>
            </RouterLink>
          </div>

          <BaseCard class="mt-8 p-6 sm:p-8">
            <div class="text-center">
              <h1 class="text-2xl font-semibold tracking-tight text-primary sm:text-3xl">
                {{ title }}
              </h1>
              <p class="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted">{{ description }}</p>
            </div>
            <div class="mt-7">
              <slot />
            </div>
            <div
              v-if="$slots.footer"
              class="mt-6 border-t border-line pt-5 text-center text-sm text-muted"
            >
              <slot name="footer" />
            </div>
          </BaseCard>

          <p class="mt-6 text-center text-xs text-muted">
            Your audio workspace, kept private to your account.
          </p>
        </div>
      </section>
    </div>
  </main>
</template>
