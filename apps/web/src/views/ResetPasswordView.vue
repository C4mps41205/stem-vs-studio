<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import AuthShell from "../components/AuthShell.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import { errorMessage } from "../services/api";
import { resetPassword } from "../services/auth";

const route = useRoute();
const router = useRouter();
const token = computed(() => (typeof route.query.token === "string" ? route.query.token : ""));
const password = ref("");
const confirmation = ref("");
const busy = ref(false);
const error = ref("");
const invalidLink = computed(() => !token.value);
const mismatch = computed(
  () => confirmation.value.length > 0 && password.value !== confirmation.value
);

async function submit() {
  if (busy.value || invalidLink.value) return;
  error.value = "";
  if (password.value !== confirmation.value) {
    error.value = "The passwords do not match.";
    return;
  }

  busy.value = true;
  try {
    await resetPassword(token.value, password.value);
    await router.replace({ name: "login", query: { reset: "1" } });
  } catch (caught) {
    error.value = errorMessage(caught, "Password reset failed. Request a new reset link.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthShell
    title="Choose a new password"
    description="Use a strong password you have not used for this account before."
  >
    <div v-if="invalidLink" class="grid gap-5">
      <p
        class="rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-sm leading-6 text-rose-200"
        role="alert"
      >
        This reset link is missing its token. Request a new password reset link.
      </p>
      <BaseButton class="w-full" to="/forgot-password" variant="primary"
        >Request a new link</BaseButton
      >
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
          id="new-password"
          v-model="password"
          autocomplete="new-password"
          described-by="new-password-requirements"
          label="New password"
          :max-length="128"
          :min-length="10"
          name="newPassword"
          required
          type="password"
        />
        <p id="new-password-requirements" class="-mt-3 text-xs leading-5 text-muted">
          Use 10–128 characters with an uppercase letter, a lowercase letter, a number, and a
          symbol.
        </p>
        <BaseInput
          id="confirm-new-password"
          v-model="confirmation"
          autocomplete="new-password"
          :described-by="mismatch ? 'password-mismatch' : undefined"
          label="Confirm new password"
          name="passwordConfirmation"
          required
          type="password"
        />
        <p v-if="mismatch" id="password-mismatch" class="-mt-3 text-xs leading-5 text-rose-300">
          The passwords do not match yet.
        </p>
        <BaseButton class="w-full" :disabled="busy" type="submit" variant="primary">
          {{ busy ? "Saving..." : "Save new password" }}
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
