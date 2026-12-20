<script setup lang="ts">
import { ref } from "vue";
import AuthShell from "../components/AuthShell.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import { errorMessage } from "../services/api";
import { register } from "../services/auth";

const email = ref("");
const password = ref("");
const confirmation = ref("");
const busy = ref(false);
const error = ref("");
const submitted = ref(false);

async function submit() {
  if (busy.value) return;
  error.value = "";
  if (password.value !== confirmation.value) {
    error.value = "The passwords do not match.";
    return;
  }

  busy.value = true;
  try {
    await register(email.value, password.value);
    submitted.value = true;
  } catch (caught) {
    error.value = errorMessage(caught, "Registration failed. Check your details and try again.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthShell
    title="Create your account"
    description="Your projects and audio files stay scoped to your account."
  >
    <p
      v-if="submitted"
      class="mb-5 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-sm leading-6 text-accent"
      role="status"
    >
      If the email is valid, a verification link will be sent. Follow that link before signing in.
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
        id="register-email"
        v-model="email"
        autocomplete="email"
        label="Email"
        name="email"
        required
        type="email"
      />
      <BaseInput
        id="register-password"
        v-model="password"
        autocomplete="new-password"
        described-by="password-requirements"
        label="Password"
        :max-length="128"
        :min-length="10"
        name="password"
        required
        type="password"
      />
      <p id="password-requirements" class="-mt-3 text-xs leading-5 text-muted">
        Use 10–128 characters with an uppercase letter, a lowercase letter, a number, and a symbol.
      </p>
      <BaseInput
        id="register-confirm-password"
        v-model="confirmation"
        autocomplete="new-password"
        label="Confirm password"
        name="passwordConfirmation"
        required
        type="password"
      />
      <BaseButton class="w-full" :disabled="busy || submitted" type="submit" variant="primary">
        {{
          busy
            ? "Creating account..."
            : submitted
              ? "Verification email requested"
              : "Create account"
        }}
      </BaseButton>
    </form>

    <template #footer>
      <p>
        Already have an account?
        <RouterLink class="font-medium text-accent underline-offset-4 hover:underline" to="/login"
          >Sign in</RouterLink
        >
      </p>
    </template>
  </AuthShell>
</template>
