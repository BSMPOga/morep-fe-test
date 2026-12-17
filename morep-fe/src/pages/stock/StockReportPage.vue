<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import SaveAsBar from "../reports/SaveAsBar.vue";
import MasterField from "../masters/MasterField.vue";
import type { Field } from "../../modules/masters/definitions";
import { leaf } from "../../modules/buying/buying";
import { reportQuery, shown, stockReport } from "../../modules/stock/reports";

// One stock report: item, warehouse and date filters above a table of what the API returns.
const route = useRoute();
const report = computed(() => stockReport(String(route.meta.report))!);
const filters = ref<Record<string, string>>({});
const rows = ref<Record<string, unknown>[]>([]);
const loading = ref(false);
// Columns hidden by the Columns menu or a saved report.
const hidden = ref<string[]>([]);
const visible = computed(() => report.value.columns.filter((column) => !hidden.value.includes(column.key)));
function applySaved(saved: Record<string, unknown>) {
	filters.value = {
		...Object.fromEntries(report.value.dates.map((date) => [date.key, date.initial()])),
		...saved,
	} as typeof filters.value;
	void load();
}
const error = ref<string | null>(null);

const ITEM: Field = { key: "itemId", label: "Item", type: "link", link: "Item" };
const WAREHOUSE: Field = {
	key: "warehouseId",
	label: "Warehouse",
	type: "link",
	link: "Warehouse",
	pick: leaf,
};

async function load() {
	loading.value = true;
	error.value = null;
	try {
		rows.value = await apiRequest(`/stock/${report.value.key}${reportQuery(filters.value)}`, { auth: true });
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the report.";
	} finally {
		loading.value = false;
	}
}

function reset() {
	hidden.value = [];
	filters.value = Object.fromEntries(report.value.dates.map((date) => [date.key, date.initial()]));
	void load();
}

watch(report, reset);
onMounted(reset);
</script>

<template>
	<DeskHeader :title="report.title">
		<template #actions>
			<SaveAsBar
				v-model:hidden="hidden"
				:slug="report.slug"
				:columns="report.columns"
				:filters="filters"
				@apply="applySaved"
			/>
			<Button variant="subtle" :loading="loading" @click="load">Refresh</Button>
		</template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
		<div class="grid gap-3 sm:grid-cols-4">
			<MasterField v-model="filters.itemId" :field="ITEM" />
			<MasterField v-model="filters.warehouseId" :field="WAREHOUSE" />
			<MasterField
				v-for="date in report.dates"
				:key="date.key"
				v-model="filters[date.key]"
				:field="{ key: date.key, label: date.label, type: 'date' }"
			/>
		</div>
		<p v-if="error" class="text-sm text-ink-red-4" role="alert">{{ error }}</p>
		<div class="relative w-full overflow-x-auto rounded-3 border border-outline-gray-1">
			<table class="w-full text-sm" :aria-label="report.title">
				<thead>
					<tr class="border-b border-outline-gray-1">
						<th
							v-for="column in visible"
							:key="column.key"
							class="whitespace-nowrap bg-surface-gray-2 p-2 text-sm text-ink-gray-5"
							:class="column.numeric ? 'text-end' : 'text-start'"
						>
							{{ column.label }}
						</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(row, index) in rows" :key="index" class="border-b border-outline-gray-1 last:border-0">
						<td
							v-for="column in visible"
							:key="column.key"
							class="whitespace-nowrap p-2"
							:class="column.numeric ? 'text-end tabular-nums' : ''"
						>
							{{ shown(row[column.key]) }}
						</td>
					</tr>
					<tr v-if="!rows.length && !loading">
						<td :colspan="visible.length" class="p-4 text-center text-ink-gray-5">No Data</td>
					</tr>
				</tbody>
			</table>
		</div>
	</div>
</template>
