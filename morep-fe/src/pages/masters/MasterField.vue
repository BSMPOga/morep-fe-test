<script setup lang="ts">
import { FormControl } from "frappe-ui";
import { computed } from "vue";
import AppLinkField from "../../components/ui/AppLinkField.vue";
import type { Field } from "../../modules/masters/definitions";

// One form field, drawn by its type. A link field searches the linked doctype on the server (AppLinkField); its
// value is the linked row's id.
const props = defineProps<{ field: Field; disabled?: boolean; bare?: boolean }>();
const model = defineModel<unknown>();

const selectOptions = computed(() => {
	const current = model.value ? String(model.value) : "";
	const values = [...(props.field.options ?? [])];
	const all = current && !values.includes(current) ? [current, ...values] : values;
	return [{ label: "", value: "" }, ...all.map((value) => ({ label: value, value }))];
});

// A list (a row's serial numbers) shows one value per line.
const text = computed({
	get: () =>
		model.value == null ? "" : Array.isArray(model.value) ? model.value.join("\n") : String(model.value),
	set: (value: string) => (model.value = value),
});
const link = computed({
	get: () => (model.value == null ? "" : String(model.value)),
	set: (value: string) => (model.value = value),
});
const checked = computed({
	get: () => Boolean(model.value),
	set: (value: boolean) => (model.value = value),
});

// A date and time: shown in the browser's time, sent as an ISO timestamp.
const local = (value: unknown) => {
	if (!value) return "";
	const date = new Date(String(value));
	if (Number.isNaN(date.getTime())) return String(value);
	return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const moment = computed({
	get: () => local(model.value),
	set: (value: string) => (model.value = value ? new Date(value).toISOString() : ""),
});

const label = computed(() => (props.bare ? undefined : props.field.label));
const locked = computed(() => props.disabled || props.field.readOnly);
</script>

<template>
	<FormControl
		v-if="field.type === 'check'"
		v-model="checked"
		type="checkbox"
		:label="field.label"
		:aria-label="field.label"
		:disabled="locked"
	/>
	<AppLinkField
		v-else-if="field.type === 'link' && field.link"
		v-model="link"
		:doctype="field.link"
		:pick="field.pick"
		:label="label"
		:aria-label="field.label"
		:disabled="locked"
		:required="field.required"
	/>
	<FormControl
		v-else-if="field.type === 'select' || field.type === 'link'"
		v-model="text"
		type="select"
		:label="label"
		:aria-label="field.label"
		:options="selectOptions"
		:disabled="locked"
		:required="field.required"
	/>
	<label v-else-if="field.type === 'datetime'" class="flex flex-col gap-1.5">
		<span v-if="label" class="text-xs text-ink-gray-5">{{ label }}</span>
		<input
			v-model="moment"
			type="datetime-local"
			:aria-label="field.label"
			:disabled="locked"
			class="h-7 rounded border border-outline-gray-2 bg-surface-base px-2 text-base text-ink-gray-8"
		/>
	</label>
	<FormControl
		v-else-if="field.type === 'text'"
		v-model="text"
		type="textarea"
		:label="label"
		:aria-label="field.label"
		:disabled="locked"
	/>
	<FormControl
		v-else
		v-model="text"
		:type="field.type === 'date' ? 'date' : 'text'"
		:inputmode="field.type === 'decimal' || field.type === 'int' ? 'decimal' : undefined"
		:label="label"
		:aria-label="field.label"
		:disabled="locked"
		:required="field.required"
	/>
</template>
