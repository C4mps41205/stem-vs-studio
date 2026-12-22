<script setup lang="ts">
import { ref } from "vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import { errorMessage } from "../services/api";
import { approveDeviceAuthorization } from "../services/auth";

defineOptions({ name: "ActivateDeviceView" });

const userCode = ref("");
const busy = ref(false);
const error = ref("");
const result = ref<"approved" | "denied" | null>(null);

async function decide(decision: "approve" | "deny") {
  if (busy.value || userCode.value.trim().length === 0) return;
  busy.value = true;
  error.value = "";
  try {
    const response = await approveDeviceAuthorization(userCode.value, decision);
    result.value = response.status;
  } catch (caught) {
    error.value = errorMessage(caught, "The device code could not be confirmed.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-xl p-4 sm:p-8">
    <BaseCard class="p-6 sm:p-8">
      <p class="text-xs font-semibold uppercase tracking-widest text-accent">Device access</p>
      <h1 class="mt-2 text-2xl font-semibold tracking-tight">Connect an app</h1>
      <p class="mt-2 text-sm leading-6 text-muted">
        Enter the code shown by Stem VS Studio on your desktop or mobile app.
      </p>

      <form class="mt-6 space-y-4" @submit.prevent="decide('approve')">
        <label class="grid gap-2 text-sm font-medium text-primary">
          Device code
          <input
            v-model="userCode"
            autocomplete="one-time-code"
            class="min-h-11 rounded-lg border border-line bg-canvas px-3 font-mono text-lg uppercase tracking-widest text-primary focus:border-accent"
            maxlength="16"
            placeholder="ABCD-EFGH"
          />
        </label>

        <p v-if="error" class="text-sm text-rose-200" role="alert">{{ error }}</p>
        <p v-if="result" class="text-sm text-emerald-200" role="status">
          {{ result === "approved" ? "Device approved." : "Device denied." }}
        </p>

        <div class="flex flex-wrap gap-2">
          <BaseButton :disabled="busy || !!result" type="submit" variant="primary">
            {{ busy ? "Confirming…" : "Approve device" }}
          </BaseButton>
          <BaseButton
            :disabled="busy || !!result"
            type="button"
            variant="secondary"
            @click="decide('deny')"
          >
            Deny
          </BaseButton>
        </div>
      </form>
    </BaseCard>
  </div>
</template>
