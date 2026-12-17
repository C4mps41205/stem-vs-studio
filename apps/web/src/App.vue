<template>
  <main class="page">
    <header class="hero">
      <p class="eyebrow">Stem VS Studio</p>
      <h1>Split tracks. Build Virtual Sound. Fast.</h1>
      <p class="subtitle">
        MVP foundation is running. Next: authentication, uploads, stem separation, and the timeline editor.
      </p>
    </header>

    <section class="cards">
      <article class="card">
        <h2>1. Upload</h2>
        <p>Import an audio file (up to 100 MB) and create a project.</p>
      </article>
      <article class="card">
        <h2>2. Split</h2>
        <p>Separate 2/4/5 stems with Spleeter and analyze tempo.</p>
      </article>
      <article class="card">
        <h2>3. Build VS</h2>
        <p>Place click and guide cues on a timeline, then export a ZIP.</p>
      </article>
    </section>

    <Timeline />
    <CueEditor />

    <footer class="status">
      <span class="dot"></span>
      <span>API target: {{ apiBaseUrl }}</span>
    </footer>
  </main>
</template>

<script setup lang="ts">
import Timeline from './components/Timeline.vue';
import CueEditor from './components/CueEditor.vue';
const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";
</script>

<script setup lang="ts">
const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";
</script>
