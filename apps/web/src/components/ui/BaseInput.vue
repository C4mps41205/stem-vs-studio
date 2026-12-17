<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    id: string;
    label: string;
    modelValue?: string;
    type?: "text" | "email" | "password" | "search" | "url" | "tel";
    placeholder?: string;
    autocomplete?: string;
    describedBy?: string;
    disabled?: boolean;
  }>(),
  {
    modelValue: "",
    type: "text",
    placeholder: "",
    autocomplete: undefined,
    describedBy: undefined,
    disabled: false
  }
);

const emit = defineEmits<{
  "update:modelValue": [value: string];
}>();

function updateValue(event: Event) {
  emit("update:modelValue", (event.currentTarget as HTMLInputElement).value);
}
</script>

<template>
  <label class="grid gap-2 text-sm font-medium text-primary" :for="props.id">
    <span>{{ props.label }}</span>
    <input
      :id="props.id"
      :autocomplete="props.autocomplete"
      :aria-describedby="props.describedBy"
      :disabled="props.disabled"
      :placeholder="props.placeholder"
      :type="props.type"
      :value="props.modelValue"
      class="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-primary placeholder:text-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
      @input="updateValue"
    />
  </label>
</template>
