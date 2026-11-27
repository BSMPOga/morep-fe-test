<script setup lang="ts">
import { Alert, Button, FormControl } from "frappe-ui";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppCheckboxGroup from "../../components/ui/AppCheckboxGroup.vue";
import FormSection from "../../desk/FormSection.vue";
import FormView from "../../desk/FormView.vue";
import { ApiError, apiRequest } from "../../api/client";
import { can } from "../../modules/access/access";
import { listRoles, listUsers, type RoleRow, type UserRow } from "./users.api";

// New user (an invitation), or an existing user's name and roles.
const route = useRoute();
const router = useRouter();
const id = computed(() => route.params.id as string | undefined);

const user = ref<UserRow | null>(null);
const roles = ref<RoleRow[]>([]);
const firstName = ref("");
const lastName = ref("");
const savedName = ref("");
const email = ref("");
const password = ref("");
const roleIds = ref<string[]>([]);
const savedRoleIds = ref<string[]>([]);
const error = ref<string | null>(null);
const message = ref<string | null>(
	route.query.invited ? "Invitation sent. The user must verify their email before signing in." : null,
);
const busy = ref(false);

const roleOptions = computed(() => roles.value.map((role) => ({ value: role.id, label: role.name })));
const nameChanged = computed(() => `${firstName.value}|${lastName.value}` !== savedName.value);
const dirty = computed(
	() =>
		!id.value ||
		nameChanged.value ||
		[...roleIds.value].sort().join() !== [...savedRoleIds.value].sort().join(),
);
const status = computed(() => {
	if (!id.value || dirty.value) return { label: "Not Saved", theme: "amber" as const };
	return user.value?.verified
		? { label: "Active", theme: "green" as const }
		: { label: "Awaiting verification", theme: "amber" as const };
});
const canSave = computed(() => (id.value ? can("core", "write") : can("core", "create")));

async function load() {
	try {
		roles.value = await listRoles();
		if (id.value) {
			user.value = (await listUsers()).find((candidate) => candidate.id === id.value) ?? null;
			if (!user.value) {
				error.value = "User not found.";
				return;
			}
			email.value = user.value.email;
			firstName.value = user.value.firstName ?? "";
			lastName.value = user.value.lastName ?? "";
			savedName.value = `${firstName.value}|${lastName.value}`;
			roleIds.value = user.value.roles.map((role) => role.id);
			savedRoleIds.value = [...roleIds.value];
		}
	} catch (cause) {
		error.value = cause instanceof ApiError ? cause.message : "Could not load the user.";
	}
}

async function save() {
	busy.value = true;
	error.value = null;
	message.value = null;
	try {
		if (id.value) {
			if (nameChanged.value) {
				await apiRequest(`/users/${id.value}`, {
					auth: true,
					method: "PUT",
					body: { firstName: firstName.value, lastName: lastName.value },
				});
				savedName.value = `${firstName.value}|${lastName.value}`;
			}
			await apiRequest(`/users/${id.value}/roles`, {
				auth: true,
				method: "PUT",
				body: { roleIds: roleIds.value },
			});
			savedRoleIds.value = [...roleIds.value];
			message.value = "Saved.";
		} else {
			const created = await apiRequest<{ id: string }>("/users", {
				auth: true,
				body: {
					firstName: firstName.value,
					lastName: lastName.value,
					email: email.value,
					password: password.value,
					roleIds: roleIds.value,
				},
			});
			await router.push({ path: `/desk/user/${created.id}`, query: { invited: "1" } });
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
	<FormView
		list-label="User"
		list-to="/desk/user"
		:title="id ? [firstName, lastName].filter(Boolean).join(' ') || email || 'User' : 'New User'"
		:status="status"
	>
		<template #actions>
			<Button v-if="canSave" variant="solid" :loading="busy" :disabled="roleIds.length === 0" @click="save"
				>Save</Button
			>
		</template>

		<div v-if="error || message" class="mx-auto w-full max-w-4xl px-5 pt-4">
			<Alert v-if="error" theme="red" :description="error" />
			<Alert v-if="message" theme="green" :description="message" />
		</div>

		<FormSection title="Account">
			<FormControl v-model="firstName" type="text" label="First Name" name="firstName" required />
			<FormControl v-model="lastName" type="text" label="Last Name" name="lastName" required />
			<FormControl
				v-model="email"
				type="email"
				label="Email"
				name="email"
				:disabled="Boolean(id)"
				:required="!id"
			/>
			<FormControl
				v-if="!id"
				v-model="password"
				type="password"
				label="Temporary password (at least 8 characters)"
				name="password"
				autocomplete="new-password"
				required
			/>
		</FormSection>

		<FormSection wide>
			<AppCheckboxGroup v-model="roleIds" legend="Roles" :options="roleOptions" />
		</FormSection>
	</FormView>
</template>
