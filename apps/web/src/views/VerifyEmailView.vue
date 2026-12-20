<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import AuthShell from "../components/AuthShell.vue";
import { ApiError, errorMessage } from "../services/api";
import { verifyEmail } from "../services/auth";

const route = useRoute();
const status = ref<"loading" | "success" | "error">("loading");
const message = ref("Verifying your email address...");

onMounted(async () => {
  const token = route.query.token;
  if (typeof token !== "string" || !token) {
    status.value = "error";
    message.value =
      "This link is missing its token. Open the complete link from the email or contact the project maintainer if it has expired.";
    return;
  }

  try {
    await verifyEmail(token);
    status.value = "success";
    message.value = "Your email is verified. You can now sign in.";
  } catch (error) {
    status.value = "error";
    message.value =
      error instanceof ApiError && error.code === "invalid_or_expired_token"
        ? "This verification link is invalid or expired. The app cannot resend verification yet; contact the project maintainer for help."
        : errorMessage(
            error,
            "Email verification failed. Check that you opened the complete link from the email."
          );
  }
});
</script>

<template>
  <AuthShell
    title="Verify your email"
    description="Complete account verification before signing in."
  >
    <p
      class="rounded-lg border px-3 py-3 text-sm leading-6"
      :class="
        status === 'error'
          ? 'border-rose-300/30 bg-rose-300/10 text-rose-200'
          : 'border-accent/30 bg-accent/10 text-accent'
      "
      :role="status === 'error' ? 'alert' : 'status'"
    >
      {{ message }}
    </p>
    <RouterLink
      v-if="status === 'success'"
      class="mt-5 inline-flex font-medium text-accent underline-offset-4 hover:underline"
      to="/login"
    >
      Continue to sign in
    </RouterLink>
  </AuthShell>
</template>
