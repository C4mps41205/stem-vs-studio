<script setup lang="ts">
import { RouterLink } from "vue-router";

type ButtonVariant = "primary" | "secondary" | "ghost";

const props = withDefaults(
  defineProps<{
    type?: "button" | "submit" | "reset";
    variant?: ButtonVariant;
    disabled?: boolean;
    to?: string;
    form?: string;
  }>(),
  {
    type: "button",
    variant: "secondary",
    disabled: false,
    to: undefined,
    form: undefined,
  }
);

const baseClasses =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100";

const variantClasses: Record<ButtonVariant, string> = {
  primary: "bg-accent text-canvas hover:bg-accent-strong",
  secondary:
    "border border-line bg-panel-raised text-primary hover:border-accent/50 hover:bg-panel",
  ghost: "text-muted hover:bg-panel-raised hover:text-primary",
};
</script>

<template>
  <RouterLink v-if="props.to" :class="[baseClasses, variantClasses[props.variant]]" :to="props.to">
    <slot />
  </RouterLink>
  <button
    v-else
    :class="[baseClasses, variantClasses[props.variant]]"
    :disabled="props.disabled"
    :form="props.form"
    :type="props.type"
  >
    <slot />
  </button>
</template>
