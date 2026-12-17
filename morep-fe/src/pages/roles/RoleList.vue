<script setup lang="ts">
import { Badge } from "frappe-ui";
import type { PermissionGrant } from "../../shared";
import { ref } from "vue";
import { useRouter } from "vue-router";
import ListView, { type ListQuery } from "../../desk/ListView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { pageRoles, type RoleRow } from "../users/users.api";

const router = useRouter();
const rows = ref<(RoleRow & { type: string; access: string })[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

const summary = (grants: PermissionGrant[]) =>
	grants.length === 0
		? "None"
		: grants.map((grant) => `${grant.resource} (${grant.actions.length})`).join(", ");

const total = ref(0);
let query: ListQuery = { filters: {}, newestFirst: true, pageSize: 20 };
let latest = 0;

// One page from the server; `append` reads the next page after the rows shown.
async function load(append = false) {
	const request = ++latest;
	loading.value = true;
	error.value = null;
	try {
		const page = await pageRoles({
			offset: append ? rows.value.length : 0,
			limit: query.pageSize,
			order: query.newestFirst ? "newest" : "oldest",
			filters: query.filters,
		});
		if (request !== latest) return;
		const loaded = page.rows.map((role) => ({
			...role,
			type: role.isSystem ? "System" : "Custom",
			access: summary(role.grants),
		}));
		const shown = new Set(append ? rows.value.map((row) => row.id) : []);
		rows.value = [...(append ? rows.value : []), ...loaded.filter((row) => !shown.has(row.id))];
		total.value = page.total;
	} catch (cause) {
		if (request === latest) error.value = cause instanceof ApiError ? cause.message : "Could not load roles.";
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
		title="Role"
		doctype-label="Role"
		:columns="[
			{ key: 'name', label: 'Role' },
			{ key: 'type', label: 'Type' },
			{ key: 'access', label: 'Access' },
		]"
		:rows="rows"
		:total="total"
		row-key="id"
		:filters="[
			{ key: 'name', label: 'Role' },
			{
				key: 'type',
				label: 'Type',
				options: [
					{ label: 'System', value: 'System' },
					{ label: 'Custom', value: 'Custom' },
				],
			},
		]"
		:loading="loading"
		:error="error"
		:can-create="can('core', 'create')"
		empty-icon="lucide-shield-check"
		empty-description="What each group of people can do."
		@create="router.push('/desk/role/new')"
		@refresh="load()"
		@query="onQuery"
		@more="load(true)"
		@open="(row) => router.push(`/desk/role/${row.id}`)"
	>
		<template #cell-type="{ row }">
			<Badge :theme="row.isSystem ? 'blue' : 'gray'" :label="String(row.type)" />
		</template>
	</ListView>
</template>
