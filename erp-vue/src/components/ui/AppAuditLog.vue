<script setup lang="ts">
import { Badge } from "frappe-ui";
import { onMounted, ref, watch } from "vue";
import AppDataTable from "./AppDataTable.vue";
import { ApiError } from "../../api/client";
import { listAudit, type AuditRow } from "../../modules/audit/audit.api";

// The history of one document: who did what, and when. Read-only.
const props = defineProps<{ doctype: string; docName: string }>();

const rows = ref<(AuditRow & Record<string, unknown>)[]>([]);
const error = ref<string | null>(null);

const themes: Record<string, "gray" | "green" | "amber" | "red" | "blue"> = {
	create: "gray",
	update: "blue",
	submit: "green",
	cancel: "red",
	amend: "amber",
};

async function load() {
	try {
		rows.value = (await listAudit(props.doctype, props.docName)) as (AuditRow & Record<string, unknown>)[];
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the history.";
	}
}

const when = (value: string) =>
	new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

onMounted(load);
watch(() => [props.doctype, props.docName], load);
</script>

<template>
	<div class="flex flex-col gap-4">
		<h3 class="text-lg font-semibold text-ink-gray-8">History</h3>
		<p v-if="error" role="alert" class="text-base text-ink-red-3">{{ error }}</p>
		<AppDataTable
			:columns="[
				{ key: 'createdAt', label: 'When' },
				{ key: 'action', label: 'Action' },
				{ key: 'actorId', label: 'By' },
			]"
			:rows="rows"
			empty-text="No history yet."
		>
			<template #cell-createdAt="{ row }">{{ when(row.createdAt) }}</template>
			<template #cell-action="{ row }">
				<Badge :theme="themes[row.action] ?? 'gray'" :label="row.action" />
			</template>
			<template #cell-actorId="{ row }">
				<span class="text-ink-gray-6">{{ row.actorName ?? (row.actorId ? "Unknown user" : "System") }}</span>
			</template>
		</AppDataTable>
	</div>
</template>
