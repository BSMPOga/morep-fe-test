<script setup lang="ts">
import { Alert, Badge, Button, FormControl } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import DeskHeader from "../../desk/DeskHeader.vue";
import FormSection from "../../desk/FormSection.vue";
import { ApiError } from "../../api/client";
import {
	downloadTemplate,
	getImport,
	importDoctypes,
	pastImports,
	previewImport,
	runImport,
	type ImportDoctype,
} from "../../modules/data-import/data-import.api";
import { doctypeFor } from "../../modules/documents/doctypes";
import {
	IMPORT_TYPES,
	customSlug,
	type DataImportResult,
	type ImportPreview,
	type ImportType,
} from "../../shared";

// Frappe's Data Import: pick a doctype, download its template, choose a CSV file, preview how its columns map,
// import, and read the log. Each record is checked as in its form; failed rows say why.
const doctypes = ref<ImportDoctype[]>([]);
const doctype = ref("");
const importType = ref<ImportType>("Insert New Records");
const submitAfterImport = ref(false);
const file = ref<File | null>(null);
const preview = ref<ImportPreview | null>(null);
const result = ref<DataImportResult | null>(null);
const history = ref<DataImportResult[]>([]);
const error = ref<string | null>(null);
const busy = ref(false);

const chosen = computed(() => doctypes.value.find((row) => row.doctype === doctype.value));
const canSubmit = computed(() => chosen.value?.submittable && importType.value === "Insert New Records");
const THEMES = { Success: "green", "Partial Success": "amber", Error: "red" } as const;

const failure = (cause: unknown, fallback: string) => (cause instanceof ApiError ? cause.message : fallback);

async function guard(run: () => Promise<void>, fallback: string) {
	busy.value = true;
	error.value = null;
	try {
		await run();
	} catch (cause) {
		error.value = failure(cause, fallback);
	} finally {
		busy.value = false;
	}
}

async function template() {
	await guard(async () => {
		const url = URL.createObjectURL(await downloadTemplate(doctype.value));
		const link = Object.assign(document.createElement("a"), { href: url, download: `${doctype.value}.csv` });
		link.click();
		URL.revokeObjectURL(url);
	}, "Could not download the template.");
}

function choose(event: Event) {
	file.value = (event.target as HTMLInputElement).files?.[0] ?? null;
	preview.value = null;
	result.value = null;
	if (file.value) void check();
}

const check = () =>
	guard(async () => {
		preview.value = await previewImport(doctype.value, file.value as File, importType.value);
	}, "Could not read the file.");

const start = () =>
	guard(async () => {
		result.value = await runImport(
			doctype.value,
			file.value as File,
			importType.value,
			Boolean(canSubmit.value && submitAfterImport.value),
		);
		history.value = await pastImports();
	}, "Could not import the file.");

const open = (id: string) =>
	guard(async () => {
		result.value = await getImport(id);
	}, "Could not load the import.");

// A document's form, by its name; masters open by id, so they are named only.
const linkOf = (row: DataImportResult, name?: string) => {
	if (!name || doctypes.value.find((d) => d.doctype === row.doctype)?.kind === "master") return null;
	const path = doctypeFor(row.doctype)?.path ?? `/desk/custom/${customSlug(row.doctype)}`;
	return `${path}/${encodeURIComponent(name)}`;
};

watch([doctype, importType], () => {
	preview.value = null;
	result.value = null;
	if (file.value && doctype.value) void check();
});

onMounted(() =>
	guard(async () => {
		[doctypes.value, history.value] = await Promise.all([importDoctypes(), pastImports()]);
	}, "Could not load the importable doctypes."),
);
</script>

<template>
	<DeskHeader>
		<template #title><h1 class="text-lg font-medium text-ink-gray-8">Data Import</h1></template>
		<template #actions>
			<Button v-if="doctype" variant="subtle" :disabled="busy" @click="template">Download Template</Button>
			<Button
				v-if="preview && !result"
				variant="solid"
				:loading="busy"
				:disabled="!preview.records"
				@click="start"
				>Start Import</Button
			>
		</template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
		<div v-if="error" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert theme="red" :description="error" />
		</div>
		<FormSection>
			<FormControl
				v-model="doctype"
				type="select"
				label="Document Type"
				:options="[
					{ label: '', value: '' },
					...doctypes.map((row) => ({ label: row.doctype, value: row.doctype })),
				]"
			/>
			<FormControl
				v-model="importType"
				type="select"
				label="Import Type"
				:options="IMPORT_TYPES.map((value) => ({ label: value, value }))"
			/>
			<label v-if="doctype" class="flex flex-col gap-1.5">
				<span class="text-xs text-ink-gray-5">Import File (CSV)</span>
				<input type="file" accept=".csv,text/csv" aria-label="Import File" @change="choose" />
			</label>
			<FormControl
				v-if="canSubmit"
				v-model="submitAfterImport"
				type="checkbox"
				label="Submit After Import"
				aria-label="Submit After Import"
			/>
		</FormSection>

		<FormSection v-if="preview && !result" :title="`Preview: ${preview.records} records`" wide>
			<table class="w-full text-sm" aria-label="Columns">
				<thead>
					<tr class="border-b border-outline-gray-1 text-ink-gray-5">
						<th class="p-2 text-start">Column</th>
						<th class="p-2 text-start">Field</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="column in preview.columns" :key="column.header" class="border-b border-outline-gray-1">
						<td class="p-2 text-ink-gray-8">{{ column.header }}</td>
						<td class="p-2" :class="column.warning ? 'text-ink-amber-3' : 'text-ink-gray-7'">
							{{ column.field ?? column.warning }}
						</td>
					</tr>
				</tbody>
			</table>
		</FormSection>

		<FormSection v-if="result" :title="`${result.doctype}: ${result.fileName}`" wide>
			<div class="mb-3 flex items-center gap-3 text-base text-ink-gray-7">
				<Badge :theme="THEMES[result.status]" :label="result.status" />
				<span>{{ result.imported }} of {{ result.total }} records imported</span>
			</div>
			<table class="w-full text-sm" aria-label="Import Log">
				<thead>
					<tr class="border-b border-outline-gray-1 text-ink-gray-5">
						<th class="p-2 text-start">Rows</th>
						<th class="p-2 text-start">Status</th>
						<th class="p-2 text-start">Record</th>
						<th class="p-2 text-start">Message</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(row, index) in result.log" :key="index" class="border-b border-outline-gray-1">
						<td class="p-2 text-ink-gray-7">{{ row.rows.join(", ") }}</td>
						<td class="p-2">
							<Badge :theme="row.success ? 'green' : 'red'" :label="row.success ? 'Success' : 'Failed'" />
						</td>
						<td class="p-2">
							<router-link
								v-if="linkOf(result, row.name)"
								:to="linkOf(result, row.name) as string"
								class="text-ink-blue-3 hover:underline"
								>{{ row.name }}</router-link
							>
							<span v-else class="text-ink-gray-8">{{ row.name }}</span>
						</td>
						<td class="p-2 text-ink-gray-7">{{ row.message }}</td>
					</tr>
				</tbody>
			</table>
		</FormSection>

		<FormSection v-if="history.length" title="Past Imports" wide>
			<ul class="flex flex-col gap-1 text-base">
				<li v-for="row in history" :key="row.id">
					<button type="button" class="text-ink-blue-3 hover:underline" @click="open(row.id)">
						{{ row.doctype }}: {{ row.fileName }}
					</button>
					<span class="text-ink-gray-5">
						· {{ row.status }}, {{ row.imported }}/{{ row.total }} ·
						{{ new Date(row.createdAt).toLocaleString() }}</span
					>
				</li>
			</ul>
		</FormSection>
	</div>
</template>
