<template>
  <section class="timeline-editor">
    <div class="controls">
      <label
        >BPM: <input v-model="bpm" type="number" min="40" max="200" @input="updateBpm"
      /></label>
      <label
        >Time Signature: <input v-model="tsNum" type="number" min="1" @input="updateTs" />/<input
          v-model="tsDen"
          type="number"
          min="1"
          @input="updateTs"
      /></label>
      <button @click="exportVS">Export Virtual Sound ZIP</button>
    </div>
    <div class="grid">
      <!-- Timeline grid placeholder -->
      <div class="ruler">
        <div v-for="(_, i) in 16" :key="i" class="beat">{{ i }}</div>
      </div>
      <div class="track">
        <div v-for="(cue, ci) in cues" :key="ci" class="cue" :style="{ left: cue.pos + '%' }">
          {{ cue.label }}
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
// M0 placeholder: replaced by the real timeline editor in M1. Intentionally unreferenced until then.
import { ref } from "vue";

const bpm = ref(120);
const tsNum = ref(4);
const tsDen = ref(4);
const cues = ref<{ label: string; pos: number }[]>([
  { label: "Intro", pos: 0 },
  { label: "Verse 1", pos: 30 },
  { label: "Chorus", pos: 65 },
]);

function updateBpm(e: Event) {
  const val = Number((e.target as HTMLInputElement).value);
  if (!isNaN(val) && val >= 40 && val <= 200) bpm.value = val;
}
function updateTs(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.name === "tsNum") tsNum.value = Math.max(1, Number(input.value));
  else if (input.name === "tsDen") tsDen.value = Math.max(1, Number(input.value));
}
function exportVS() {
  // TODO: call API POST /api/projects/:id/export
  alert("Export triggered (stub). BPM=" + bpm.value + " TS=" + tsNum.value + "/" + tsDen.value);
}
</script>

<style scoped>
.page {
  max-width: 900px;
  margin: 0 auto;
}
.hero {
  background: #1e293b;
  color: #f1f1f1;
  padding: 2rem;
  text-align: center;
}
.hero h1 {
  margin: 0.5rem 0;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 1rem;
  margin: 1rem 0;
}
.card {
  background: #f8f9fa;
  border: 1px solid #e2e8f0;
  padding: 1rem;
  border-radius: 6px;
}
.timeline-editor {
  margin: 2rem 0;
}
.controls {
  margin-bottom: 1rem;
}
.controls label {
  margin-right: 1rem;
}
.grid {
  border: 1px solid #cbd5e0;
  height: 200px;
  position: relative;
}
.ruler {
  display: flex;
  height: 20px;
  background: #e2e8f0;
}
.ruler .beat {
  flex: 1;
  font-size: 0.7rem;
  color: #64748b;
}
.track {
  height: 100%;
  background: #fff;
  position: relative;
}
.cue {
  position: absolute;
  background: #3182ce;
  color: white;
  padding: 2px 4px;
  border-radius: 4px;
  font-size: 0.75rem;
  min-width: 30px;
  text-align: center;
}
.status {
  padding: 1rem;
  background: #f1f1f1;
  text-align: center;
  font-size: 0.85rem;
}
</style>
