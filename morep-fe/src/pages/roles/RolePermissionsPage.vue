<script setup lang="ts">
import type { PermissionGrant } from "../../shared";
import { Alert, Button, FormControl } from "frappe-ui";
import { computed, onMounted, ref, watch } from "vue";
import PermissionMatrix from "../../components/ui/PermissionMatrix.vue";
import DeskHeader from "../../desk/DeskHeader.vue";
import FormSection from "../../desk/FormSection.vue";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../../modules/access/access";
import { listRoles, type RoleRow } from "../users/users.api";

// Role Permissions Manager: pick a role and set what it can do in each module.
const roles = ref<RoleRow[]>([]);
const roleId = ref("");
const grants = ref<PermissionGrant[]>([]);
const error = ref<string | null>(null);
const message = ref<string | null>(null);
const busy = ref(false);

const role = computed(() => roles.value.find((candidate) => candidate.id === roleId.value));
const locked = computed(() => role.value?.isSystem ?? false);
const options = computed(() =>
	roles.value.map((candidate) => ({ label: candidate.name, value: candidate.id })),
);

watch(role, (value) => {
	grants.value = value ? value.grants.map((grant) => ({ ...grant, actions: [...grant.actions] })) : [];
	message.value = null;
});

async function load() {
	try {
		roles.value = await listRoles();
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load roles.";
	}
}

async function save() {
	busy.value = true;
	error.value = null;
	try {
		await apiRequest(`/roles/${roleId.value}/permissions`, {
			auth: true,
			method: "PUT",
			body: { grants: grants.value },
		});
		await load();
		message.value = "Permissions saved.";
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not save. Try again.";
	} finally {
		busy.value = false;
	}
}

onMounted(load);
</script>

<template>
	<DeskHeader title="Role Permissions">
		<template #actions>
			<Button v-if="role && !locked && can('core', 'write')" variant="solid" :loading="busy" @click="save"
				>Save</Button
			>
		</template>
	</DeskHeader>
	<div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>
		<FormSection>
			<FormControl
				v-model="roleId"
				type="select"
				label="Role"
				placeholder="Select a role"
				:options="options"
			/>
		</FormSection>
		<FormSection v-if="role" :title="`Permissions for ${role.name}`" wide>
			<p v-if="locked" class="mb-3 text-base text-ink-gray-5">
				System Manager can do everything and cannot be changed.
			</p>
			<PermissionMatrix v-model="grants" :disabled="locked || !can('core', 'write')" />
		</FormSection>
	</div>
</template>
