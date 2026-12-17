<script setup lang="ts">
import { Button, FormControl } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ApiError } from "../../api/client";
import DeskHeader from "../../desk/DeskHeader.vue";
import {
	cell,
	download,
	reportCsv,
	reportDoctypes,
	reportFields,
	runReport,
	savedReport,
	saveReport,
	type ReportDoctype,
} from "../../modules/reports/reports.api";
import {
	REPORT_AGGREGATES,
	REPORT_EXPORT_MAX,
	REPORT_OPERATORS,
	totalsRow,
	type ReportField,
	type ReportFields,
	type ReportResult,
	type ReportSettings,
	type SavedReport,
} from "../../shared";
import { listRoles, type RoleRow } from "../users/users.api";
import { masterFor } from "../../modules/masters/definitions";
import { doctypeFor } from "../../modules/documents/doctypes";

// Frappe's Report Builder: pick a doctype's columns (and one child table's), filter, sort, group, total; run, page,
// export; save under a name for the company, optionally only for some roles. `?report=<id>` opens a saved one.
const PAGE = 100;
const route = useRoute();
const router = useRouter();
const doctypes = ref<ReportDoctype[]>([]);
const roles = ref<RoleRow[]>([]);
const doctype = ref("");
const meta = ref<ReportFields>({ fields: [], tables: [] });
const blankSettings = (): ReportSettings => ({
	columns: [],
	filters: [],
	sort: null,
	groupBy: null,
	addTotalsRow: false,
});
const settings = ref<ReportSettings>(blankSettings());
const result = ref<ReportResult | null>(null);
const offset = ref(0);
const saved = ref<SavedReport | null>(null);
const reportName = ref("");
const roleIds = ref<string[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

const all = computed<ReportField[]>(() => [
	...meta.value.fields,
	...meta.value.tables.flatMap((t) => t.fields),
]);
const options = (fields: ReportField[]) => [
	{ label: "", value: "" },
	...fields.map((field) => ({
		label: field.label + (field.key.includes(".") ? ` (${field.key.split(".")[0]})` : ""),
		value: field.key,
	})),
];
const numbers = computed(() => all.value.filter((field) => field.type === "number"));
const totals = computed(() =>
	result.value && settings.value.addTotalsRow && !settings.value.groupBy
		? totalsRow(result.value.columns, result.value.rows)
		: null,
);

async function attempt(task: () => Promise<void>, fallback: string) {
	loading.value = true;
	error.value = null;
	notice.value = null;
	try {
		await task();
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : fallback;
	} finally {
		loading.value = false;
	}
}

async function chooseDoctype(name: string, keep?: ReportSettings) {
	doctype.value = name;
	result.value = null;
	offset.value = 0;
	if (!name) return;
	meta.value = await reportFields(name);
	settings.value = keep ?? { ...blankSettings(), columns: defaultColumns(name) };
	await run();
}

// The doctype's list view columns (Frappe starts from them), else its first fields.
function defaultColumns(name: string) {
	const listed = [...(masterFor(name)?.columns ?? []), ...(doctypeFor(name)?.listColumns ?? [])].map(
		(column) => column.key,
	);
	const keys = new Set(meta.value.fields.map((field) => field.key));
	const picked = ["name", ...listed.filter((key) => key !== "name" && keys.has(key))];
	return picked.length > 1 ? picked : meta.value.fields.slice(0, 4).map((field) => field.key);
}

function run(page = 0) {
	return attempt(async () => {
		offset.value = page;
		result.value = await runReport(doctype.value, { ...cleaned(), limit: PAGE, offset: page });
	}, "Could not run the report.");
}

// Empty filter rows and half-set sort or group-by are left out.
function cleaned(): ReportSettings {
	const { sort, groupBy } = settings.value;
	return {
		...settings.value,
		filters: settings.value.filters.filter((filter) => filter.field),
		sort: sort?.field ? sort : null,
		groupBy: groupBy?.field ? { ...groupBy, on: groupBy.aggregate === "Count" ? null : groupBy.on } : null,
	};
}

function toggle(key: string, on: boolean) {
	const columns = settings.value.columns.filter((column) => column !== key);
	settings.value.columns = on ? [...columns, key] : columns;
}

const exportCsv = () =>
	attempt(async () => {
		const full = await runReport(doctype.value, { ...cleaned(), limit: REPORT_EXPORT_MAX, offset: 0 });
		download(reportCsv(full.columns, full.rows), `${reportName.value || doctype.value}.csv`);
	}, "Could not export the report.");

const save = () =>
	attempt(async () => {
		const mine =
			saved.value?.canEdit && saved.value.name === reportName.value.trim() ? saved.value.id : undefined;
		saved.value = await saveReport(
			{
				reportName: reportName.value,
				reportType: "Report Builder",
				referenceDoctype: doctype.value,
				settings: cleaned(),
				roleIds: roleIds.value,
			},
			mine,
		);
		await router.replace({ query: { report: saved.value.id } });
		notice.value = "Saved.";
	}, "Could not save the report.");

async function openSaved(id: string) {
	const report = await savedReport(id);
	saved.value = report;
	reportName.value = report.name;
	roleIds.value = report.roleIds;
	await chooseDoctype(report.referenceDoctype ?? "", {
		...blankSettings(),
		...(report.settings as ReportSettings),
	});
}

watch(
	() => route.query.report,
	(id) => id && id !== saved.value?.id && attempt(() => openSaved(String(id)), "Could not open the report."),
);
onMounted(() =>
	attempt(async () => {
		[doctypes.value, roles.value] = await Promise.all([reportDoctypes(), listRoles().catch(() => [])]);
		if (route.query.report) await openSaved(String(route.query.report));
	}, "Could not load the Report Builder."),
);
</script>

<template>
	<DeskHeader :title="saved ? saved.name : 'Report Builder'">
		<template #actions>
			<Button v-if="doctype" variant="subtle" :disabled="loading" @click="exportCsv">Export CSV</Button>
			<Button v-if="doctype" variant="solid" :loading="loading" @click="run(0)">Run</Button>
		</template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
		<div class="grid gap-3 sm:grid-cols-4">
			<FormControl
				type="select"
				label="Document Type"
				:model-value="doctype"
				:options="[
					{ label: '', value: '' },
					...doctypes.map((d) => ({ label: d.doctype, value: d.doctype })),
				]"
				@update:model-value="
					(value: string) => attempt(() => chooseDoctype(value), 'Could not load the fields.')
				"
			/>
		</div>

		<template v-if="doctype">
			<details class="rounded-3 border border-outline-gray-1 p-3">
				<summary class="cursor-pointer text-sm text-ink-gray-8">
					Pick Columns ({{ settings.columns.length }})
				</summary>
				<div class="mt-3 flex flex-col gap-3">
					<fieldset
						v-for="group in [{ key: '', label: doctype, fields: meta.fields }, ...meta.tables]"
						:key="group.key"
						class="flex flex-wrap gap-x-4 gap-y-1"
					>
						<legend class="mb-1 text-xs text-ink-gray-5">{{ group.label }}</legend>
						<label v-for="field in group.fields" :key="field.key" class="flex items-center gap-1.5 text-sm">
							<input
								type="checkbox"
								:checked="settings.columns.includes(field.key)"
								@change="toggle(field.key, ($event.target as HTMLInputElement).checked)"
							/>
							{{ field.label }}
						</label>
					</fieldset>
				</div>
			</details>

			<section class="flex flex-col gap-2" aria-label="Filters">
				<div
					v-for="(filter, index) in settings.filters"
					:key="index"
					class="grid items-end gap-2 sm:grid-cols-[1fr_10rem_1fr_auto]"
				>
					<FormControl
						v-model="filter.field"
						type="select"
						:label="`Filter ${index + 1}`"
						:options="options(all)"
					/>
					<FormControl
						v-model="filter.operator"
						type="select"
						label="Operator"
						:options="REPORT_OPERATORS.map((op) => ({ label: op, value: op }))"
					/>
					<FormControl
						v-if="!filter.operator.startsWith('is ')"
						v-model="filter.value"
						:type="all.find((f) => f.key === filter.field)?.type === 'date' ? 'date' : 'text'"
						label="Value"
					/>
					<span v-else />
					<Button
						variant="ghost"
						:aria-label="`Remove filter ${index + 1}`"
						@click="settings.filters.splice(index, 1)"
					>
						<span class="lucide-x size-4" aria-hidden="true" />
					</Button>
				</div>
				<div>
					<Button variant="subtle" @click="settings.filters.push({ field: '', operator: '=', value: '' })"
						>Add Filter</Button
					>
				</div>
			</section>

			<div class="grid gap-3 sm:grid-cols-6">
				<FormControl
					type="select"
					label="Sort By"
					:model-value="settings.sort?.field ?? ''"
					:options="options(all)"
					@update:model-value="
						(field: string) => (settings.sort = { field, order: settings.sort?.order ?? 'asc' })
					"
				/>
				<FormControl
					type="select"
					label="Sort Order"
					:model-value="settings.sort?.order ?? 'asc'"
					:options="[
						{ label: 'Ascending', value: 'asc' },
						{ label: 'Descending', value: 'desc' },
					]"
					@update:model-value="
						(order: 'asc' | 'desc') => (settings.sort = { field: settings.sort?.field ?? '', order })
					"
				/>
				<FormControl
					type="select"
					label="Group By"
					:model-value="settings.groupBy?.field ?? ''"
					:options="options(all)"
					@update:model-value="
						(field: string) =>
							(settings.groupBy = { aggregate: 'Count', on: null, ...settings.groupBy, field })
					"
				/>
				<FormControl
					type="select"
					label="Aggregate"
					:model-value="settings.groupBy?.aggregate ?? 'Count'"
					:options="REPORT_AGGREGATES.map((a) => ({ label: a, value: a }))"
					@update:model-value="
						(aggregate: 'Count' | 'Sum' | 'Average') =>
							(settings.groupBy = { field: '', on: null, ...settings.groupBy, aggregate })
					"
				/>
				<FormControl
					v-if="settings.groupBy && settings.groupBy.aggregate !== 'Count'"
					type="select"
					label="Of"
					:model-value="settings.groupBy.on ?? ''"
					:options="options(numbers)"
					@update:model-value="(on: string) => settings.groupBy && (settings.groupBy.on = on)"
				/>
				<FormControl
					v-model="settings.addTotalsRow"
					type="checkbox"
					label="Add Totals Row"
					class="self-end"
				/>
			</div>
		</template>

		<p v-if="error" class="text-sm text-ink-red-4" role="alert">{{ error }}</p>
		<p v-if="notice" class="text-sm text-ink-green-4" role="status">{{ notice }}</p>

		<div v-if="result" class="relative w-full overflow-x-auto rounded-3 border border-outline-gray-1">
			<table class="w-full text-sm" aria-label="Report">
				<thead>
					<tr class="border-b border-outline-gray-1">
						<th
							v-for="column in result.columns"
							:key="column.key"
							class="whitespace-nowrap bg-surface-gray-2 p-2 text-sm text-ink-gray-5"
							:class="column.type === 'number' ? 'text-end' : 'text-start'"
						>
							{{ column.label }}
						</th>
					</tr>
				</thead>
				<tbody>
					<tr
						v-for="(row, index) in result.rows"
						:key="index"
						class="border-b border-outline-gray-1 last:border-0"
					>
						<td
							v-for="column in result.columns"
							:key="column.key"
							class="whitespace-nowrap p-2"
							:class="column.type === 'number' ? 'text-end tabular-nums' : ''"
						>
							{{ cell(column, row[column.key]) }}
						</td>
					</tr>
					<tr v-if="totals && result.rows.length" class="font-medium text-ink-gray-9">
						<td
							v-for="(column, c) in result.columns"
							:key="column.key"
							class="whitespace-nowrap p-2"
							:class="column.type === 'number' ? 'text-end tabular-nums' : ''"
						>
							{{ totals[column.key] ?? (c === 0 ? "Total" : "") }}
						</td>
					</tr>
					<tr v-if="!result.rows.length">
						<td :colspan="result.columns.length || 1" class="p-4 text-center text-ink-gray-5">No Data</td>
					</tr>
				</tbody>
			</table>
		</div>
		<div v-if="result && result.total > PAGE" class="flex items-center gap-2 text-sm text-ink-gray-5">
			<Button variant="subtle" :disabled="offset === 0 || loading" @click="run(offset - PAGE)"
				>Previous</Button
			>
			<span>{{ offset + 1 }}–{{ Math.min(offset + PAGE, result.total) }} of {{ result.total }}</span>
			<Button
				variant="subtle"
				:disabled="offset + PAGE >= result.total || loading"
				@click="run(offset + PAGE)"
			>
				Next
			</Button>
		</div>

		<section
			v-if="doctype"
			class="flex flex-col gap-3 border-t border-outline-gray-1 pt-4"
			aria-label="Save Report"
		>
			<div class="grid gap-3 sm:grid-cols-4">
				<FormControl v-model="reportName" label="Report Name" />
			</div>
			<fieldset class="flex flex-wrap gap-x-4 gap-y-1">
				<legend class="mb-1 text-xs text-ink-gray-5">
					Only for these roles (none: everyone who can read {{ doctype }})
				</legend>
				<label v-for="role in roles" :key="role.id" class="flex items-center gap-1.5 text-sm">
					<input v-model="roleIds" type="checkbox" :value="role.id" />
					{{ role.name }}
				</label>
			</fieldset>
			<div>
				<Button variant="solid" :disabled="!reportName.trim() || loading" @click="save">
					{{ saved?.canEdit && saved.name === reportName.trim() ? "Save" : "Save As" }}
				</Button>
			</div>
		</section>
	</div>
</template>
