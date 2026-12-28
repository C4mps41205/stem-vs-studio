<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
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
const useRecoveryCode = ref(false);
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

const title = computed(() =>
  requiresTwoFactor.value ? "Two-factor authentication" : "Welcome back"
);

const description = computed(() =>
  requiresTwoFactor.value
    ? "Confirm the second factor to finish signing in to your account."
    : "Sign in to access your projects and separated tracks."
);

async function focusInput(id: string) {
  await nextTick();
  document.getElementById(id)?.focus();
}

function backToCredentials() {
  requiresTwoFactor.value = false;
  useRecoveryCode.value = false;
  verificationCode.value = "";
  error.value = "";
  void focusInput("login-password");
}

function toggleRecoveryCode() {
  useRecoveryCode.value = !useRecoveryCode.value;
  verificationCode.value = "";
  void focusInput(useRecoveryCode.value ? "login-recovery-code" : "login-two-factor");
}

async function retrySession() {
  await initializeSession(true);
}

async function submit() {
  if (busy.value) return;
  error.value = "";

  const code = verificationCode.value.trim();
  if (requiresTwoFactor.value) {
    if (!code) {
      error.value = "Enter your two-factor code to continue.";
      return;
    }
    if (!useRecoveryCode.value && !/^\d{6}$/.test(code)) {
      error.value =
        "Enter the six-digit code from your authenticator app, or switch to a recovery code.";
      return;
    }
  }

  busy.value = true;

  try {
    const result = await login({
      email: email.value,
      password: password.value,
      ...(requiresTwoFactor.value
        ? useRecoveryCode.value
          ? { recoveryCode: code }
          : { totpCode: code }
        : {}),
    });
    if (result.requiresTwoFactor) {
      const enteringTwoFactor = !requiresTwoFactor.value;
      requiresTwoFactor.value = true;
      if (enteringTwoFactor) {
        void focusInput(useRecoveryCode.value ? "login-recovery-code" : "login-two-factor");
      } else {
        error.value = "Verification is still required. Check your code and try again.";
      }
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
  <AuthShell :description="description" :title="title">
    <p
      v-if="notice && !requiresTwoFactor"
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
      <template v-if="requiresTwoFactor">
        <div
          class="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm"
        >
          <span class="truncate text-muted">{{ email }}</span>
          <button
            aria-label="Change account email"
            class="shrink-0 rounded text-xs font-semibold text-accent underline-offset-4 hover:underline"
            type="button"
            @click="backToCredentials"
          >
            Change account
          </button>
        </div>
        <BaseInput
          :id="useRecoveryCode ? 'login-recovery-code' : 'login-two-factor'"
          v-model="verificationCode"
          :autocomplete="useRecoveryCode ? 'off' : 'one-time-code'"
          described-by="two-factor-help"
          :inputmode="useRecoveryCode ? undefined : 'numeric'"
          :label="useRecoveryCode ? 'Recovery code' : 'Authenticator code'"
          :max-length="useRecoveryCode ? undefined : 6"
          name="verificationCode"
          :placeholder="useRecoveryCode ? 'One of your saved recovery codes' : '000000'"
          required
        />
        <p id="two-factor-help" class="-mt-3 text-xs leading-5 text-muted">
          {{
            useRecoveryCode
              ? "Each recovery code works once. Use one of the codes you saved when you enabled two-factor authentication."
              : "Open your authenticator app and enter the current six-digit code."
          }}
        </p>
        <div class="-mt-2 text-right">
          <button
            class="rounded text-sm font-medium text-accent underline-offset-4 hover:underline"
            type="button"
            @click="toggleRecoveryCode"
          >
            {{ useRecoveryCode ? "Use an authenticator code" : "Use a recovery code" }}
          </button>
        </div>
      </template>

      <template v-else>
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
        <div class="-mt-2 text-right">
          <RouterLink
            class="rounded text-sm font-medium text-accent underline-offset-4 hover:underline"
            to="/forgot-password"
          >
            Forgot password?
          </RouterLink>
        </div>
      </template>

      <BaseButton class="w-full" :disabled="busy" type="submit" variant="primary">
        {{
          busy
            ? requiresTwoFactor
              ? "Verifying..."
              : "Signing in..."
            : requiresTwoFactor
              ? "Verify and sign in"
              : "Sign in"
        }}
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
