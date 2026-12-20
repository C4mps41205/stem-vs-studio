<script setup lang="ts">
import { RouterView } from "vue-router";
import { routeTransitionName } from "./services/navigation";
</script>

<template>
  <RouterView v-slot="{ Component, route }">
    <Transition :name="routeTransitionName(route.name)" mode="out-in">
      <component :is="Component" v-if="Component" :key="route.matched[0]?.path ?? route.path" />
    </Transition>
    <div
      v-if="!Component"
      class="grid min-h-dvh place-items-center bg-canvas"
      role="status"
      aria-label="Loading Stem VS Studio"
    >
      <span aria-hidden="true" class="size-10 animate-pulse rounded-xl bg-accent/80" />
    </div>
  </RouterView>
</template>
