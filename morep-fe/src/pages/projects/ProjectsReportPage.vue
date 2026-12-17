<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import SaveAsBar from "../reports/SaveAsBar.vue";
import MasterField from "../masters/MasterField.vue";
import { MANUFACTURING_REPORTS } from "../../modules/manufacturing/reports";
import { PROJECTS_REPORTS, projectsQuery, reportStart } from "../../modules/projects/reports";

// One project or manufacturing report: its filters above one table.
const route = useRoute();
const report = computed(() =>
	[...PROJECTS_REPORTS, ...MANUFACTURING_REPORTS].find((one) => one.key === route.meta.report)!,
);
const filters = ref<Record<string, unknown>>({});
const rows = ref<Record<string, unknown>[]>([]);
const loading = ref(false);
// Columns hidden by the Columns menu or a saved report.
const hidden = ref<string[]>([]);
const visible = computed(() => report.value.columns.filter((column) => !hidden.value.includes(column.key)));
function applySaved(saved: Record<string, unknown>) {
	filters.value = { ...{}, ...saved } as typeof filters.value;
	void load();
}
const error = ref<string | null>(null);

async function load() {
	loading.value = true;
	error.value = null;
	try {
		// A report needing a filter (a BOM) waits for it.
		if (report.value.filters.some((field) => field.required && !filters.value[field.key])) {
			rows.value = [];
			return;
		}
		const result = await apiRequest<Record<string, unknown>[] | { items: Record<string, unknown>[] }>(
			`${report.value.endpoint ?? "/projects/reports"}/${report.value.key}${projectsQuery(filters.value)}`,
			{ auth: true },
		);
		rows.value = Array.isArray(result) ? result : result.items;
	} catch (cause) {
		rows.value = [];
		error.value = cause instanceof ApiError ? cause.message : "Could not load the report.";
	} finally {
		loading.value = false;
	}
}

function reset() {
	hidden.value = [];
	filters.value = report.value.filters.some((field) => field.key === "fromDate") ? reportStart() : {};
	void load();
}

watch(report, reset);
watch(
	() => report.value.filters.filter((field) => field.required).map((field) => filters.value[field.key]),
	() => void load(),
);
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
		<div v-if="report.filters.length" class="grid gap-3 sm:grid-cols-4">
			<MasterField
				v-for="field in report.filters"
				:key="field.key"
				v-model="filters[field.key]"
				:field="field"
			/>
		</div>
		<p v-if="error" role="alert" class="text-base text-ink-red-4">{{ error }}</p>
		<table :aria-label="report.title" class="w-full text-base">
			<thead>
				<tr class="text-left text-sm text-ink-gray-6">
					<th
						v-for="column in visible"
						:key="column.key"
						:class="column.numeric ? 'text-end' : ''"
						class="py-1"
					>
						{{ column.label }}
					</th>
				</tr>
			</thead>
			<tbody>
				<tr v-for="(row, index) in rows" :key="index" class="border-t border-outline-gray-1">
					<td
						v-for="column in visible"
						:key="column.key"
						:class="column.numeric ? 'text-end tabular-nums' : ''"
						class="py-1"
					>
						{{ row[column.key] ?? "" }}
					</td>
				</tr>
			</tbody>
		</table>
		<p v-if="!loading && !rows.length && !error" class="text-base text-ink-gray-6">Nothing to show.</p>
	</div>
</template>
