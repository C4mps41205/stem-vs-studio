<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseCard from "../components/ui/BaseCard.vue";
import { errorMessage } from "../services/api";
import { authState, deleteAccount } from "../services/auth";

defineOptions({ name: "AccountView" });

const router = useRouter();
const email = ref(authState.user?.email ?? "");
const password = ref("");
const totpCode = ref("");
const recoveryCode = ref("");
const confirmed = ref(false);
const busy = ref(false);
const error = ref("");

async function submit() {
  if (busy.value || !confirmed.value) return;
  busy.value = true;
  error.value = "";
  try {
    await deleteAccount({
      email: email.value,
      password: password.value,
      ...(totpCode.value.trim() ? { totpCode: totpCode.value.trim() } : {}),
      ...(recoveryCode.value.trim() ? { recoveryCode: recoveryCode.value.trim() } : {}),
    });
    await router.replace({ name: "login" });
  } catch (caught) {
    error.value = errorMessage(caught, "The account could not be deleted.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-2xl p-4 sm:p-8">
    <BaseCard class="p-6 sm:p-8">
      <p class="text-xs font-semibold uppercase tracking-widest text-rose-200">Danger zone</p>
      <h1 class="mt-2 text-2xl font-semibold tracking-tight">Delete account</h1>
      <p class="mt-2 text-sm leading-6 text-muted">
        This permanently deletes your account, projects, audio files, lyrics, chord analyses and
        session tokens. It cannot be undone.
      </p>

      <form class="mt-6 space-y-4" @submit.prevent="submit">
        <label class="grid gap-2 text-sm font-medium text-primary">
          Confirm your e-mail
          <input
            v-model="email"
            autocomplete="email"
            class="min-h-11 rounded-lg border border-line bg-canvas px-3 text-primary focus:border-accent"
            type="email"
          />
        </label>
        <label class="grid gap-2 text-sm font-medium text-primary">
          Password
          <input
            v-model="password"
            autocomplete="current-password"
            class="min-h-11 rounded-lg border border-line bg-canvas px-3 text-primary focus:border-accent"
            type="password"
          />
        </label>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="grid gap-2 text-sm font-medium text-primary">
            Two-factor code (if enabled)
            <input
              v-model="totpCode"
              autocomplete="one-time-code"
              class="min-h-11 rounded-lg border border-line bg-canvas px-3 text-primary focus:border-accent"
              inputmode="numeric"
            />
          </label>
          <label class="grid gap-2 text-sm font-medium text-primary">
            Recovery code (alternative)
            <input
              v-model="recoveryCode"
              class="min-h-11 rounded-lg border border-line bg-canvas px-3 text-primary focus:border-accent"
            />
          </label>
        </div>
        <label class="flex items-start gap-2 text-sm text-muted">
          <input v-model="confirmed" class="mt-1 accent-rose-300" type="checkbox" />
          I understand this permanently deletes my account and all stored audio.
        </label>

        <p v-if="error" class="text-sm text-rose-200" role="alert">{{ error }}</p>

        <BaseButton :disabled="busy || !confirmed" type="submit" variant="primary">
          {{ busy ? "Deleting…" : "Delete my account" }}
        </BaseButton>
      </form>
    </BaseCard>
  </div>
</template>
