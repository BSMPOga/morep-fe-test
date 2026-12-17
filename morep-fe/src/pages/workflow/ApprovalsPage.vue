<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import ListView from "../../desk/ListView.vue";
import { ApiError, apiRequest } from "../../api/client";
import { doctypeFor } from "../../modules/documents/doctypes";
import { customSlug } from "../../shared";

// The documents waiting on an action from one of the user's roles (GET /workflow/actions).
interface Pending {
	doctype: string;
	name: string;
	state: string;
	style: string | null;
	since: string;
}

const router = useRouter();
const rows = ref<(Pending & { key: string; waiting: string })[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

async function load() {
	loading.value = true;
	error.value = null;
	try {
		const pending = await apiRequest<Pending[]>("/workflow/actions", { auth: true });
		rows.value = pending.map((row) => ({
			...row,
			key: `${row.doctype}/${row.name}`,
			waiting: new Date(row.since).toLocaleString(),
		}));
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load approvals.";
	} finally {
		loading.value = false;
	}
}

function open(row: Record<string, unknown>) {
	const path = doctypeFor(String(row.doctype))?.path ?? `/desk/custom/${customSlug(String(row.doctype))}`;
	if (path) void router.push(`${path}/${encodeURIComponent(String(row.name))}`);
}

onMounted(load);
</script>

<template>
	<ListView
		title="Approvals"
		doctype-label="Approval"
		:columns="[
			{ key: 'doctype', label: 'Document Type' },
			{ key: 'name', label: 'Document' },
			{ key: 'state', label: 'State' },
			{ key: 'waiting', label: 'Waiting Since' },
		]"
		:rows="rows"
		row-key="key"
		:filters="[
			{ key: 'doctype', label: 'Document Type' },
			{ key: 'state', label: 'State' },
		]"
		:loading="loading"
		:error="error"
		empty-icon="lucide-inbox"
		empty-description="Documents waiting for your action under a workflow."
		@refresh="load()"
		@open="open"
	/>
</template>
