<script setup lang="ts">
import { withLink, type Field } from "../../modules/masters/definitions";
import ChildTable from "../masters/ChildTable.vue";
import MasterField from "../masters/MasterField.vue";

// Custom fields in two columns, bound to an object of values by fieldname (a body's `custom`, or a custom DocType's
// whole body). Table fields take the full width.
const props = defineProps<{ fields: Field[]; disabled?: boolean }>();
const model = defineModel<Record<string, unknown>>({ default: () => ({}) });

const set = (key: string, value: unknown) => (model.value = { ...model.value, [key]: value });
const rows = (key: string) => (model.value[key] as Record<string, unknown>[] | undefined) ?? [];
</script>

<template>
	<div class="grid grid-cols-1 gap-x-10 gap-y-4 sm:grid-cols-2">
		<template v-for="field in props.fields" :key="field.key">
			<div v-if="field.type === 'table'" class="col-span-full">
				<ChildTable
					:model-value="rows(field.key)"
					:field="field"
					:disabled="disabled"
					@update:model-value="(value) => set(field.key, value)"
				/>
			</div>
			<MasterField
				v-else
				:model-value="model[field.key]"
				:field="withLink(field, model)"
				:disabled="disabled"
				@update:model-value="(value) => set(field.key, value)"
			/>
		</template>
	</div>
</template>
