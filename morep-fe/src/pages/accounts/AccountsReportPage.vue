<script setup lang="ts">
import { Button } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ApiError, apiRequest } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import SaveAsBar from "../reports/SaveAsBar.vue";
import MasterField from "../masters/MasterField.vue";
import { withLink } from "../../modules/masters/definitions";
import { accountsQuery, accountsReport, reportTable, type ReportTable } from "../../modules/accounts/reports";

// One financial report: its filters above one table. Groups are indented under their parents; totals stand out.
const route = useRoute();
const report = computed(() => accountsReport(String(route.meta.report))!);
const filters = ref<Record<string, unknown>>({});
const table = ref<ReportTable>({ columns: [], rows: [] });
const loading = ref(false);
// Columns hidden by the Columns menu or a saved report.
const hidden = ref<string[]>([]);
const visible = computed(() => table.value.columns.filter((column) => !hidden.value.includes(column.key)));
function applySaved(saved: Record<string, unknown>) {
	filters.value = { ...report.value.initial(), ...saved } as typeof filters.value;
	void load();
}
const error = ref<string | null>(null);

const shown = (value: unknown) => (value === null || value === undefined ? "" : String(value));

async function load() {
	loading.value = true;
	error.value = null;
	try {
		const data = await apiRequest<Record<string, unknown>>(
			`/accounts/${report.value.key}${accountsQuery(filters.value)}`,
			{ auth: true },
		);
		table.value = reportTable(report.value.key, data, Boolean(filters.value.groupBy));
	} catch (cause) {
		table.value = { columns: [], rows: [] };
		error.value = cause instanceof ApiError ? cause.message : "Could not load the report.";
	} finally {
		loading.value = false;
	}
}

function reset() {
	hidden.value = [];
	filters.value = report.value.initial();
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
				:columns="table.columns"
				:filters="filters"
				@apply="applySaved"
			/>
			<Button variant="subtle" :loading="loading" @click="load">Refresh</Button>
		</template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
		<div class="grid gap-3 sm:grid-cols-4">
			<MasterField
				v-for="field in report.filters"
				:key="field.key"
				v-model="filters[field.key]"
				:field="withLink(field, filters)"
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
					<tr
						v-for="(row, index) in table.rows"
						:key="index"
						class="border-b border-outline-gray-1 last:border-0"
						:class="row.strong ? 'font-medium text-ink-gray-9' : ''"
					>
						<td
							v-for="(column, c) in visible"
							:key="column.key"
							class="whitespace-nowrap p-2"
							:class="column.numeric ? 'text-end tabular-nums' : ''"
							:style="
								c === 0 && row.indent ? { paddingInlineStart: `${0.5 + row.indent * 1.25}rem` } : undefined
							"
						>
							{{ shown(row.cells[column.key]) }}
						</td>
					</tr>
					<tr v-if="!table.rows.length && !loading">
						<td :colspan="visible.length || 1" class="p-4 text-center text-ink-gray-5">No Data</td>
					</tr>
				</tbody>
			</table>
		</div>
	</div>
</template>
