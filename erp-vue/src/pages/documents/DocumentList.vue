<script setup lang="ts">
import { Badge } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import ListView from "../../desk/ListView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { createDocument, listDocuments, type DocumentRow } from "../../modules/documents/documents.api";
import { doctypeFor } from "../../modules/documents/doctypes";
import { statusTheme } from "../../modules/buying/buying";

const STATUS = ["Draft", "Submitted", "Cancelled"];
// Buying statuses (To Bill, Unpaid, ...) are filtered by what the list holds.
const THEMES = ["gray", "green", "red"] as const;

const route = useRoute();
const router = useRouter();
const definition = computed(() => doctypeFor(String(route.meta.doctype))!);
const rows = ref<(DocumentRow & { status: string; postingDate: string })[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

async function load() {
	loading.value = true;
	error.value = null;
	try {
		rows.value = (await listDocuments(definition.value.doctype)).map((doc) => ({
			...doc,
			status: doc.status ?? STATUS[doc.docstatus] ?? "",
			postingDate: String(doc.payload?.postingDate ?? ""),
		}));
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the list.";
	} finally {
		loading.value = false;
	}
}

async function create() {
	try {
		const doc = await createDocument(definition.value.doctype);
		await router.push(`${definition.value.path}/${encodeURIComponent(doc.name)}`);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not create the document.";
	}
}

onMounted(load);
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
		@refresh="load"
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
