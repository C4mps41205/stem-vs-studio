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
    inputmode?: "none" | "text" | "tel" | "url" | "email" | "numeric" | "decimal" | "search";
    name?: string;
    required?: boolean;
    minLength?: number;
    maxLength?: number;
  }>(),
  {
    modelValue: "",
    type: "text",
    placeholder: "",
    autocomplete: undefined,
    describedBy: undefined,
    disabled: false,
    inputmode: undefined,
    name: undefined,
    required: false,
    minLength: undefined,
    maxLength: undefined,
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
      :inputmode="props.inputmode"
      :maxlength="props.maxLength"
      :minlength="props.minLength"
      :name="props.name"
      :placeholder="props.placeholder"
      :required="props.required"
      :type="props.type"
      :value="props.modelValue"
      class="min-h-11 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-primary placeholder:text-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
      @input="updateValue"
    />
  </label>
</template>
