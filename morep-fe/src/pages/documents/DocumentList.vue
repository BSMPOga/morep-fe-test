<script setup lang="ts">
import { Badge } from "frappe-ui";
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import ListView, { type ListQuery } from "../../desk/ListView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { createDocument, pageDocuments, type DocumentRow } from "../../modules/documents/documents.api";
import { doctypeFor, type DoctypeDefinition } from "../../modules/documents/doctypes";
import { statusTheme } from "../../modules/buying/buying";

// The Status filter picks a docstatus; the server filters on it. Buying statuses (To Bill, Unpaid, ...) show in
// the column but are not a filter.
const STATUS = ["Draft", "Submitted", "Cancelled"];
const THEMES = ["gray", "green", "red"] as const;

const props = defineProps<{ definition?: DoctypeDefinition }>();
const route = useRoute();
const router = useRouter();
// A custom DocType comes with its definition; its list columns read the payload (`payload.title`).
const definition = computed(() => props.definition ?? doctypeFor(String(route.meta.doctype))!);
const rows = ref<(DocumentRow & { status: string; postingDate: string })[]>([]);
const total = ref(0);
const loading = ref(true);
const error = ref<string | null>(null);
let query: ListQuery = { filters: {}, newestFirst: true, pageSize: 20 };
// Only the latest request may fill the list, so a slow earlier answer cannot overwrite a newer filter's rows.
let latest = 0;

// `append` loads the next page after the rows shown; otherwise the first page replaces them.
async function load(append = false) {
	const request = ++latest;
	loading.value = true;
	error.value = null;
	try {
		const docstatus = STATUS.indexOf(query.filters.status ?? "");
		const page = await pageDocuments(definition.value.doctype, {
			offset: append ? rows.value.length : 0,
			limit: query.pageSize,
			name: query.filters.name?.trim(),
			docstatus: docstatus < 0 ? undefined : docstatus,
			order: query.newestFirst ? "newest" : "oldest",
		});
		if (request !== latest) return;
		const loaded = page.rows.map((doc) => ({
			...doc,
			status: doc.status ?? STATUS[doc.docstatus] ?? "",
			postingDate: String(doc.payload?.postingDate ?? ""),
			...(definition.value.fields
				? Object.fromEntries(
						Object.entries(doc.payload ?? {}).map(([key, value]) => [`payload.${key}`, value]),
					)
				: {}),
		}));
		// A document created since the last page shifts the offsets; skip rows already shown.
		const shown = new Set(append ? rows.value.map((row) => row.id) : []);
		rows.value = [...(append ? rows.value : []), ...loaded.filter((row) => !shown.has(row.id))];
		total.value = page.total;
	} catch (cause) {
		if (request === latest)
			error.value = cause instanceof ApiError ? cause.message : "Could not load the list.";
	} finally {
		if (request === latest) loading.value = false;
	}
}

function onQuery(next: ListQuery) {
	query = next;
	void load();
}

async function create() {
	try {
		const doc = await createDocument(definition.value.doctype);
		await router.push(`${definition.value.path}/${encodeURIComponent(doc.name)}`);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not create the document.";
	}
}
</script>

<template>
	<ListView
		:title="definition.label"
		:doctype-label="definition.label"
		:columns="[
			{ key: 'name', label: 'ID' },
			{ key: 'status', label: 'Status' },
			...(definition.listColumns ?? [{ key: 'postingDate', label: 'Posting Date' }]),
		]"
		:rows="rows"
		:total="total"
		row-key="id"
		:filters="[
			{ key: 'name', label: 'ID' },
			{
				key: 'status',
				label: 'Status',
				options: STATUS.map((label) => ({ label, value: label })),
			},
		]"
		:loading="loading"
		:error="error"
		:can-create="can(definition.module, 'create')"
		:empty-icon="definition.icon"
		:empty-description="definition.description"
		@create="create"
		@refresh="load()"
		@query="onQuery"
		@more="load(true)"
		@open="(row) => router.push(`${definition.path}/${encodeURIComponent(String(row.name))}`)"
	>
		<template #cell-status="{ row }">
			<Badge
				:theme="
					row.docstatus === 0 || !definition.listColumns
						? (THEMES[Number(row.docstatus)] ?? 'gray')
						: statusTheme(String(row.status))
				"
				:label="String(row.status)"
			/>
		</template>
	</ListView>
</template>
