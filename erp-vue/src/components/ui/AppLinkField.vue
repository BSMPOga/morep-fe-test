<script setup lang="ts">
import { FormControl } from "frappe-ui";
import { onMounted, ref } from "vue";

// A select whose options come from the API. Pass a loader that returns the options.
export interface LinkOption {
	label: string;
	value: string;
}

const props = defineProps<{ label: string; load: () => Promise<LinkOption[]>; placeholder?: string }>();
const model = defineModel<string>({ default: "" });
const options = ref<LinkOption[]>([]);
const failed = ref(false);

onMounted(async () => {
	try {
		options.value = await props.load();
	} catch {
		failed.value = true;
	}
});
</script>

<template>
	<FormControl
		v-model="model"
		type="select"
		:label="props.label"
		:options="options"
		:placeholder="failed ? 'Could not load options' : props.placeholder"
	/>
</template>
