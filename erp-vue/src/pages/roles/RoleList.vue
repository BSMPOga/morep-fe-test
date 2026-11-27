<script setup lang="ts">
import { Badge } from "frappe-ui";
import type { PermissionGrant } from "../../shared";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import ListView from "../../desk/ListView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { listRoles, type RoleRow } from "../users/users.api";

const router = useRouter();
const rows = ref<(RoleRow & { type: string; access: string })[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

const summary = (grants: PermissionGrant[]) =>
	grants.length === 0
		? "None"
		: grants.map((grant) => `${grant.resource} (${grant.actions.length})`).join(", ");

async function load() {
	loading.value = true;
	error.value = null;
	try {
		rows.value = (await listRoles()).map((role) => ({
			...role,
			type: role.isSystem ? "System" : "Custom",
			access: summary(role.grants),
		}));
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load roles.";
	} finally {
		loading.value = false;
	}
}

onMounted(load);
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
		@refresh="load"
		@open="(row) => router.push(`/desk/role/${row.id}`)"
	>
		<template #cell-type="{ row }">
			<Badge :theme="row.isSystem ? 'blue' : 'gray'" :label="String(row.type)" />
		</template>
	</ListView>
</template>
