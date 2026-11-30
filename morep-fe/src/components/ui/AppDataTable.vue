<script setup lang="ts" generic="T extends Record<string, unknown>">
import { FormControl } from "frappe-ui";
import { computed, ref } from "vue";

// A list in the Frappe desk table style, with an optional search. A cell can be customised with a slot named cell-<key>.
export interface Column {
	key: string;
	label: string;
}

const props = defineProps<{
	columns: Column[];
	rows: T[];
	emptyText?: string;
	searchable?: boolean;
}>();

const query = ref("");
const visible = computed(() => {
	const needle = query.value.trim().toLowerCase();
	if (!needle) {
		return props.rows;
	}
	return props.rows.filter((row) => JSON.stringify(row).toLowerCase().includes(needle));
});
</script>

<template>
	<div class="flex flex-col gap-3">
		<div v-if="searchable" class="max-w-xs">
			<FormControl v-model="query" type="text" label="Search" name="search" />
		</div>
		<div class="relative w-full overflow-x-auto rounded-3 border border-outline-gray-1">
			<table class="w-full caption-bottom text-sm">
				<thead class="[&_tr]:border-b">
					<tr>
						<th
							v-for="column in columns"
							:key="column.key"
							class="whitespace-nowrap bg-surface-gray-2 p-2 text-start align-middle text-sm text-ink-gray-5"
						>
							{{ column.label }}
						</th>
					</tr>
				</thead>
				<tbody class="[&_tr:last-child]:border-0">
					<tr
						v-for="(row, index) in visible"
						:key="index"
						class="border-b transition-all hover:bg-surface-gray-1"
					>
						<td
							v-for="column in columns"
							:key="column.key"
							class="whitespace-nowrap p-2 align-middle text-base"
						>
							<slot :name="`cell-${column.key}`" :row="row">{{ row[column.key] }}</slot>
						</td>
					</tr>
					<tr v-if="visible.length === 0" class="border-b">
						<td :colspan="columns.length" class="p-6 text-center text-base text-ink-gray-5">
							{{ emptyText ?? "Nothing to show yet." }}
						</td>
					</tr>
				</tbody>
			</table>
		</div>
	</div>
</template>
