<script setup lang="ts">
import { Badge } from "frappe-ui";
import { ref } from "vue";
import { useRouter } from "vue-router";
import ListView, { type ListQuery } from "../../desk/ListView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { pageUsers, type UserRow } from "./users.api";

const router = useRouter();
const rows = ref<(UserRow & { status: string; roleNames: string })[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

const total = ref(0);
let query: ListQuery = { filters: {}, newestFirst: true, pageSize: 20 };
let latest = 0;

// One page from the server; `append` reads the next page after the rows shown.
async function load(append = false) {
	const request = ++latest;
	loading.value = true;
	error.value = null;
	try {
		const page = await pageUsers({
			offset: append ? rows.value.length : 0,
			limit: query.pageSize,
			order: query.newestFirst ? "newest" : "oldest",
			filters: query.filters,
		});
		if (request !== latest) return;
		const loaded = page.rows.map((user) => ({
			...user,
			status: user.verified ? "Active" : "Awaiting verification",
			roleNames:
				(user.roles.map((role) => role.name).join(", ") || "No roles") +
				(user.inherited ? " (inherited)" : ""),
		}));
		const shown = new Set(append ? rows.value.map((row) => row.id) : []);
		rows.value = [...(append ? rows.value : []), ...loaded.filter((row) => !shown.has(row.id))];
		total.value = page.total;
	} catch (cause) {
		if (request === latest) error.value = cause instanceof ApiError ? cause.message : "Could not load users.";
	} finally {
		if (request === latest) loading.value = false;
	}
}

function onQuery(next: ListQuery) {
	query = next;
	void load();
}
</script>

<template>
	<ListView
		title="User"
		doctype-label="User"
		:columns="[
			{ key: 'fullName', label: 'Name' },
			{ key: 'email', label: 'Email' },
			{ key: 'status', label: 'Status' },
			{ key: 'roleNames', label: 'Roles' },
		]"
		:rows="rows"
		:total="total"
		row-key="id"
		:filters="[
			{ key: 'fullName', label: 'Name' },
			{ key: 'email', label: 'Email' },
			{
				key: 'status',
				label: 'Status',
				options: [
					{ label: 'Active', value: 'Active' },
					{ label: 'Awaiting verification', value: 'Awaiting verification' },
				],
			},
		]"
		:loading="loading"
		:error="error"
		:can-create="can('core', 'create')"
		empty-icon="lucide-users"
		empty-description="People who can sign in to your company."
		@create="router.push('/desk/user/new')"
		@refresh="load()"
		@query="onQuery"
		@more="load(true)"
		@open="(row) => router.push(`/desk/user/${row.id}`)"
	>
		<template #cell-status="{ row }">
			<Badge :theme="row.verified ? 'green' : 'amber'" :label="String(row.status)" />
		</template>
	</ListView>
</template>
