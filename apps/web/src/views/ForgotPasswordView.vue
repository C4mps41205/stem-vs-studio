<script setup lang="ts">
import { ref } from "vue";
import AuthShell from "../components/AuthShell.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import { errorMessage } from "../services/api";
import { requestPasswordReset } from "../services/auth";

const email = ref("");
const busy = ref(false);
const error = ref("");
const submitted = ref(false);

async function submit() {
  if (busy.value || submitted.value) return;
  busy.value = true;
  error.value = "";
  try {
    await requestPasswordReset(email.value);
    submitted.value = true;
  } catch (caught) {
    error.value = errorMessage(caught, "Password reset could not be requested. Try again.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthShell
    title="Reset your password"
    description="Enter your account email and we will send a reset link if it exists."
  >
    <p
      v-if="submitted"
      class="mb-5 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-sm leading-6 text-accent"
      role="status"
    >
      If the email exists, a password reset link will be sent.
    </p>
    <p
      v-if="error"
      class="mb-5 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-sm text-rose-200"
      role="alert"
    >
      {{ error }}
    </p>
    <form class="grid gap-5" @submit.prevent="submit">
      <BaseInput
        id="reset-request-email"
        v-model="email"
        autocomplete="email"
        label="Email"
        name="email"
        required
        type="email"
      />
      <BaseButton class="w-full" :disabled="busy || submitted" type="submit" variant="primary">
        {{ busy ? "Sending..." : "Send reset link" }}
      </BaseButton>
    </form>
    <template #footer>
      <RouterLink class="font-medium text-accent underline-offset-4 hover:underline" to="/login"
        >Back to sign in</RouterLink
      >
    </template>
  </AuthShell>
</template>
