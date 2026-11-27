<script setup lang="ts">
import { Badge } from "frappe-ui";
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import ListView from "../../desk/ListView.vue";
import { ApiError } from "../../api/client";
import { can } from "../../modules/access/access";
import { listUsers, type UserRow } from "./users.api";

const router = useRouter();
const rows = ref<(UserRow & { status: string; roleNames: string })[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

async function load() {
	loading.value = true;
	error.value = null;
	try {
		rows.value = (await listUsers()).map((user) => ({
			...user,
			status: user.verified ? "Active" : "Awaiting verification",
			roleNames: user.roles.map((role) => role.name).join(", ") || "No roles",
		}));
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load users.";
	} finally {
		loading.value = false;
	}
}

onMounted(load);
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
		@refresh="load"
		@open="(row) => router.push(`/desk/user/${row.id}`)"
	>
		<template #cell-status="{ row }">
			<Badge :theme="row.verified ? 'green' : 'amber'" :label="String(row.status)" />
		</template>
	</ListView>
</template>
