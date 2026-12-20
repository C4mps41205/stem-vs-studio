<template>
  <section class="cue-editor">
    <h2>Cue Editor</h2>
    <p>Placeholder for drag‑and‑drop cue placement.</p>
    <button @click="addCue">Add Cue</button>
  </section>
</template>

<script setup lang="ts">
// M0 placeholder: replaced by the real cue editor in M1. Intentionally unreferenced until then.
const addCue = () => {
  // TODO: implement cue addition logic
  alert("Add cue clicked");
};
</script>

<style scoped>
.cue-editor {
  margin: 2rem 0;
}
</style>
