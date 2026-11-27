<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed } from "vue";
import { blank, withLink, type Field } from "../../modules/masters/definitions";
import MasterField from "./MasterField.vue";

// A child table: one row per line, a column per field, with Add Row and Remove, as in an ERPNext form.
// `display` gives read-only columns their value (an amount the form computes).
const props = defineProps<{
	field: Field;
	disabled?: boolean;
	display?: (index: number, key: string) => unknown;
}>();
const model = defineModel<Record<string, unknown>[]>({ default: () => [] });
const columns = computed(() => props.field.columns ?? []);

function set(index: number, key: string, value: unknown) {
	model.value = model.value.map((line, i) => (i === index ? { ...line, [key]: value } : line));
}

const add = () => (model.value = [...model.value, blank(columns.value)]);
const remove = (index: number) => (model.value = model.value.filter((_, i) => i !== index));
</script>

<template>
	<div class="flex flex-col gap-2">
		<p class="text-base font-medium text-ink-gray-8">{{ field.label }}</p>
		<div class="relative w-full overflow-x-auto rounded-3 border border-outline-gray-1">
			<table class="w-full text-sm" :aria-label="field.label">
				<thead>
					<tr class="border-b border-outline-gray-1">
						<th class="w-10 bg-surface-gray-2 p-2 text-start text-sm text-ink-gray-5">No.</th>
						<th
							v-for="column in columns"
							:key="column.key"
							class="bg-surface-gray-2 p-2 text-start text-sm text-ink-gray-5"
						>
							{{ column.label }}
						</th>
						<th class="bg-surface-gray-2 p-2"></th>
					</tr>
				</thead>
				<tbody>
					<tr
						v-for="(line, index) in model"
						:key="index"
						class="border-b border-outline-gray-1 last:border-0"
					>
						<td class="p-2 text-ink-gray-5">{{ index + 1 }}</td>
						<td v-for="column in columns" :key="column.key" class="p-2">
							<span
								v-if="column.readOnly && display"
								class="block text-end tabular-nums text-ink-gray-8"
								:aria-label="column.label"
								>{{ display(index, column.key) }}</span
							>
							<MasterField
								v-else
								:field="withLink(column, line)"
								:model-value="line[column.key]"
								:disabled="disabled"
								bare
								@update:model-value="(value: unknown) => set(index, column.key, value)"
							/>
						</td>
						<td class="p-2 text-end">
							<Button
								v-if="!disabled"
								variant="ghost"
								theme="red"
								size="sm"
								:aria-label="`Remove row ${index + 1}`"
								@click="remove(index)"
							>
								<template #icon><span class="lucide-trash-2 size-4" aria-hidden="true" /></template>
							</Button>
						</td>
					</tr>
					<tr v-if="model.length === 0">
						<td :colspan="columns.length + 2" class="p-4 text-center text-ink-gray-5">No Data</td>
					</tr>
				</tbody>
			</table>
		</div>
		<div v-if="!disabled">
			<Button variant="subtle" size="sm" @click="add">Add Row</Button>
		</div>
	</div>
</template>
