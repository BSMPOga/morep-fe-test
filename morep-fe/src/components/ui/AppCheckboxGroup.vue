<script setup lang="ts">
import { Checkbox } from "frappe-ui";

// A group of checkboxes bound to an array of values.
export interface CheckboxOption {
	value: string;
	label: string;
}

const props = defineProps<{ legend: string; options: CheckboxOption[] }>();
const model = defineModel<string[]>({ default: () => [] });

function setChecked(value: string, checked: boolean) {
	const without = model.value.filter((item) => item !== value);
	model.value = checked ? [...without, value] : without;
}
</script>

<template>
	<fieldset class="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3">
		<legend class="mb-2 text-base font-medium text-ink-gray-8">{{ props.legend }}</legend>
		<Checkbox
			v-for="option in props.options"
			:key="option.value"
			:name="option.value"
			:label="option.label"
			:model-value="model.includes(option.value)"
			@update:model-value="
				(checked: boolean | 0 | 1 | undefined) => setChecked(option.value, Boolean(checked))
			"
		/>
	</fieldset>
</template>
