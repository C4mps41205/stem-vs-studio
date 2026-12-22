<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import AuthShell from "../components/AuthShell.vue";
import DesktopDeviceLogin from "../components/auth/DesktopDeviceLogin.vue";
import BaseButton from "../components/ui/BaseButton.vue";
import BaseInput from "../components/ui/BaseInput.vue";
import { isElectronRuntime } from "../platform/electron";
import { ApiError, errorMessage } from "../services/api";
import { authState, initializeSession, login } from "../services/auth";

const route = useRoute();
const router = useRouter();
const isDesktop = isElectronRuntime();
const email = ref("");
const password = ref("");
const verificationCode = ref("");
const requiresTwoFactor = ref(false);
const busy = ref(false);
const error = ref("");

const notice = computed(() => {
  if (route.query.verified === "1") return "Your email is verified. Sign in to continue.";
  if (route.query.registered === "1")
    return "If the email is valid, a verification link will be sent.";
  if (route.query.reset === "1") return "Your password was reset. Sign in with your new password.";
  if (route.query.notice === "logout-failed")
    return "You were signed out locally, but the server could not confirm logout. Try again when the API is available.";
  return "";
});

async function retrySession() {
  await initializeSession(true);
}

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";

  try {
    const code = verificationCode.value.trim();
    const result = await login({
      email: email.value,
      password: password.value,
      ...(requiresTwoFactor.value && /^\d{6}$/.test(code)
        ? { totpCode: code }
        : requiresTwoFactor.value && code
          ? { recoveryCode: code }
          : {}),
    });
    if (result.requiresTwoFactor) {
      requiresTwoFactor.value = true;
      return;
    }

    const redirect = route.query.redirect;
    const destination =
      typeof redirect === "string" && redirect.startsWith("/") && !redirect.startsWith("//")
        ? redirect
        : { name: "library" };
    await router.replace(destination);
  } catch (caught) {
    if (caught instanceof ApiError && caught.code === "email_not_verified") {
      error.value =
        "Verify your email using the link sent to your inbox. If it expired, contact the project maintainer; resending is not available yet.";
    } else {
      error.value = errorMessage(caught, "Sign in failed. Check your details and try again.");
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthShell
    title="Welcome back"
    description="Sign in to access your projects and separated tracks."
  >
    <p
      v-if="notice"
      class="mb-5 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-sm text-accent"
      role="status"
    >
      {{ notice }}
    </p>
    <p
      v-if="authState.status !== 'unavailable' && authState.sessionError"
      class="mb-5 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-sm text-rose-200"
      role="alert"
    >
      {{ authState.sessionError }}
    </p>
    <div
      v-if="authState.status === 'unavailable'"
      class="mb-5 rounded-lg border border-rose-300/30 bg-rose-300/10 p-3 text-sm text-rose-200"
    >
      <p role="alert">{{ authState.sessionError }}</p>
      <BaseButton class="mt-3" type="button" variant="ghost" @click="retrySession"
        >Retry session check</BaseButton
      >
    </div>
    <p
      v-if="error"
      class="mb-5 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-sm text-rose-200"
      role="alert"
    >
      {{ error }}
    </p>

    <DesktopDeviceLogin v-if="isDesktop" />

    <form v-else class="grid gap-5" @submit.prevent="submit">
      <BaseInput
        id="login-email"
        v-model="email"
        autocomplete="email"
        label="Email"
        name="email"
        required
        type="email"
      />
      <BaseInput
        id="login-password"
        v-model="password"
        autocomplete="current-password"
        label="Password"
        name="password"
        required
        type="password"
      />
      <BaseInput
        v-if="requiresTwoFactor"
        id="login-two-factor"
        v-model="verificationCode"
        autocomplete="one-time-code"
        described-by="two-factor-help"
        label="Authenticator or recovery code"
        name="verificationCode"
        required
      />
      <p v-if="requiresTwoFactor" id="two-factor-help" class="-mt-3 text-xs leading-5 text-muted">
        Enter a six-digit authenticator code or an unused recovery code.
      </p>
      <div class="-mt-2 text-right">
        <RouterLink
          class="text-sm font-medium text-accent underline-offset-4 hover:underline"
          to="/forgot-password"
        >
          Forgot password?
        </RouterLink>
      </div>
      <BaseButton class="w-full" :disabled="busy" type="submit" variant="primary">
        {{ busy ? "Signing in..." : requiresTwoFactor ? "Verify and sign in" : "Sign in" }}
      </BaseButton>
    </form>

    <template #footer>
      <p>
        New to Stem VS Studio?
        <RouterLink
          class="font-medium text-accent underline-offset-4 hover:underline"
          to="/register"
          >Create an account</RouterLink
        >
      </p>
    </template>
  </AuthShell>
</template>
