<script setup lang="ts">
import { ref } from "vue";
import AuthShell from "../components/AuthShell.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import { errorMessage } from "../services/api";
import { requestPasswordReset } from "../services/auth";

const email = ref("");
const submittedEmail = ref("");
const busy = ref(false);
const error = ref("");
const submitted = ref(false);

async function submit() {
  if (busy.value || submitted.value) return;
  busy.value = true;
  error.value = "";
  try {
    const target = email.value.trim();
    await requestPasswordReset(target);
    submittedEmail.value = target;
    submitted.value = true;
  } catch (caught) {
    error.value = errorMessage(caught, "Password reset could not be requested. Try again.");
  } finally {
    busy.value = false;
  }
}

function startOver() {
  submitted.value = false;
  error.value = "";
  email.value = "";
  submittedEmail.value = "";
}
</script>

<template>
  <AuthShell
    title="Reset your password"
    description="Enter your account email and we will send a reset link if it exists."
  >
    <div v-if="submitted" class="grid gap-5">
      <div class="rounded-xl border border-accent/30 bg-accent/10 p-4" role="status">
        <p class="flex items-center gap-2 text-sm font-semibold text-accent">
          <span aria-hidden="true" class="size-1.5 rounded-full bg-accent" />
          Check your inbox
        </p>
        <p class="mt-2 text-sm leading-6 text-accent/80">
          If an account exists for
          <span class="font-medium text-accent">{{ submittedEmail }}</span>, a password reset link
          is on its way. The link is single-use and expires shortly.
        </p>
      </div>
      <BaseButton class="w-full" to="/login" variant="primary">Back to sign in</BaseButton>
      <button
        class="mx-auto rounded text-sm font-medium text-muted underline-offset-4 hover:text-primary hover:underline"
        type="button"
        @click="startOver"
      >
        Use a different email
      </button>
    </div>

    <template v-else>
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
        <BaseButton class="w-full" :disabled="busy" type="submit" variant="primary">
          {{ busy ? "Sending..." : "Send reset link" }}
        </BaseButton>
      </form>
    </template>

    <template #footer>
      <RouterLink class="font-medium text-accent underline-offset-4 hover:underline" to="/login"
        >Back to sign in</RouterLink
      >
    </template>
  </AuthShell>
</template>
