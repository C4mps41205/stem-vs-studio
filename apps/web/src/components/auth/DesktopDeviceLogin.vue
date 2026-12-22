<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import BaseButton from "../ui/BaseButton.vue";
import { platform } from "../../platform";
import { errorMessage } from "../../services/api";
import { completeAppLogin } from "../../services/auth";
import {
  pollDeviceAuthorization,
  startDeviceAuthorization,
  type DeviceAuthorizationStart,
} from "../../services/device-auth";

const route = useRoute();
const router = useRouter();
const start = ref<DeviceAuthorizationStart | null>(null);
const state = ref<"starting" | "waiting" | "error">("starting");
const error = ref("");

let controller: AbortController | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

function clearTimer() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function schedule(milliseconds: number, currentGeneration: number) {
  clearTimer();
  timer = setTimeout(() => void poll(currentGeneration), Math.max(1000, milliseconds));
}

async function poll(currentGeneration: number) {
  const current = start.value;
  if (!current || !controller || currentGeneration !== generation) return;
  try {
    const result = await pollDeviceAuthorization(current.deviceCode, controller.signal);
    if (currentGeneration !== generation) return;
    if (result.status === "approved") {
      await completeAppLogin(result);
      const redirect = route.query.redirect;
      const destination =
        typeof redirect === "string" && redirect.startsWith("/") && !redirect.startsWith("//")
          ? redirect
          : { name: "library" };
      await router.replace(destination);
      return;
    }
    schedule(
      (current.interval + (result.status === "slow_down" ? 5 : 0)) * 1000,
      currentGeneration
    );
  } catch (caught) {
    if (isAbort(caught) || currentGeneration !== generation) return;
    state.value = "error";
    error.value = errorMessage(caught, "The device could not be connected.");
  }
}

async function begin() {
  generation += 1;
  const currentGeneration = generation;
  controller?.abort();
  controller = new AbortController();
  clearTimer();
  start.value = null;
  state.value = "starting";
  error.value = "";
  try {
    start.value = await startDeviceAuthorization(controller.signal);
    if (currentGeneration !== generation) return;
    state.value = "waiting";
    schedule(start.value.interval * 1000, currentGeneration);
  } catch (caught) {
    if (isAbort(caught) || currentGeneration !== generation) return;
    state.value = "error";
    error.value = errorMessage(caught, "The device code could not be created.");
  }
}

function openBrowser() {
  if (start.value) void platform.externalLinks.open(start.value.verificationUri);
}

onMounted(() => void begin());
onBeforeUnmount(() => {
  generation += 1;
  clearTimer();
  controller?.abort();
});
</script>

<template>
  <div class="space-y-5">
    <div v-if="state === 'starting'" class="text-sm text-muted" role="status">
      Preparing a device code…
    </div>

    <template v-else-if="start">
      <div class="rounded-xl border border-line bg-panel-raised/50 p-4 text-center">
        <p class="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Device code</p>
        <p class="mt-2 font-mono text-3xl font-semibold tracking-[0.18em] text-accent">
          {{ start.userCode }}
        </p>
        <p class="mt-2 text-xs leading-5 text-muted">
          Open the verification page, sign in and enter this code. This window will connect
          automatically.
        </p>
      </div>

      <BaseButton class="w-full" type="button" variant="primary" @click="openBrowser">
        Open verification page
      </BaseButton>

      <p v-if="state === 'waiting'" class="text-center text-xs text-muted" role="status">
        Waiting for approval…
      </p>
      <p v-else-if="state === 'error'" class="text-center text-xs text-rose-200" role="alert">
        {{ error }}
      </p>
      <BaseButton v-if="state === 'error'" class="w-full" type="button" @click="begin">
        Try again
      </BaseButton>
    </template>

    <template v-else>
      <p class="text-sm text-rose-200" role="alert">{{ error }}</p>
      <BaseButton class="w-full" type="button" @click="begin">Try again</BaseButton>
    </template>
  </div>
</template>
