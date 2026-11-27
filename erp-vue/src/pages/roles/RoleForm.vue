<script setup lang="ts">
import type { PermissionGrant } from "../../shared";
import { Alert, Button, FormControl } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import PermissionMatrix from "../../components/ui/PermissionMatrix.vue";
import FormSection from "../../desk/FormSection.vue";
import FormView from "../../desk/FormView.vue";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../../modules/access/access";
import { listRoles, type RoleRow } from "../users/users.api";

// A new role, or an existing role's permissions. System Manager is shown but cannot change.
const route = useRoute();
const router = useRouter();
const id = computed(() => route.params.id as string | undefined);

const role = ref<RoleRow | null>(null);
const name = ref("");
const grants = ref<PermissionGrant[]>([]);
const saved = ref("[]");
const error = ref<string | null>(null);
const message = ref<string | null>(route.query.created ? "Role created." : null);
const busy = ref(false);

const locked = computed(() => role.value?.isSystem ?? false);
const dirty = computed(() => !id.value || JSON.stringify(grants.value) !== saved.value);
const status = computed(() => {
	if (locked.value) return { label: "System", theme: "blue" as const };
	return dirty.value ? { label: "Not Saved", theme: "amber" as const } : undefined;
});
const canSave = computed(() => !locked.value && (id.value ? can("core", "write") : can("core", "create")));

async function load() {
	if (!id.value) return;
	try {
		role.value = (await listRoles()).find((candidate) => candidate.id === id.value) ?? null;
		if (!role.value) {
			error.value = "Role not found.";
			return;
		}
		name.value = role.value.name;
		grants.value = role.value.grants;
		saved.value = JSON.stringify(grants.value);
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the role.";
	}
}

async function save() {
	busy.value = true;
	error.value = null;
	message.value = null;
	try {
		if (id.value) {
			await apiRequest(`/roles/${id.value}/permissions`, {
				auth: true,
				method: "PUT",
				body: { grants: grants.value },
			});
			saved.value = JSON.stringify(grants.value);
			message.value = "Permissions saved.";
		} else {
			const created = await apiRequest<{ id: string }>("/roles", {
				auth: true,
				body: { name: name.value, grants: grants.value },
			});
			await router.push({ path: `/desk/role/${created.id}`, query: { created: "1" } });
		}
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not save. Try again.";
	} finally {
		busy.value = false;
	}
}

onMounted(load);
</script>

<template>
	<FormView list-label="Role" list-to="/desk/role" :title="id ? name || 'Role' : 'New Role'" :status="status">
		<template #actions>
			<Button v-if="canSave" variant="solid" :loading="busy" @click="save">Save</Button>
		</template>

		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>

		<FormSection>
			<FormControl
				v-model="name"
				type="text"
				label="Role name"
				name="roleName"
				:maxlength="60"
				:disabled="Boolean(id)"
				required
			/>
		</FormSection>

		<FormSection title="Permissions" wide>
			<p v-if="locked" class="mb-3 text-base text-ink-gray-5">
				System Manager can do everything and cannot be changed.
			</p>
			<PermissionMatrix v-model="grants" :disabled="locked || !canSave" />
		</FormSection>
	</FormView>
</template>
