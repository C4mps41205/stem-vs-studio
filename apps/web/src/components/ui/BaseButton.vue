<script setup lang="ts">
type ButtonVariant = "primary" | "secondary" | "ghost";

const props = withDefaults(
  defineProps<{
    type?: "button" | "submit" | "reset";
    variant?: ButtonVariant;
    disabled?: boolean;
  }>(),
  {
    type: "button",
    variant: "secondary",
    disabled: false
  }
);

const baseClasses =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";

const variantClasses: Record<ButtonVariant, string> = {
  primary: "bg-accent text-canvas hover:bg-accent-strong",
  secondary: "border border-line bg-panel-raised text-primary hover:border-accent/50 hover:bg-panel",
  ghost: "text-muted hover:bg-panel-raised hover:text-primary"
};
</script>

<template>
  <button
    :class="[baseClasses, variantClasses[props.variant]]"
    :disabled="props.disabled"
    :type="props.type"
  >
    <slot />
  </button>
</template>
