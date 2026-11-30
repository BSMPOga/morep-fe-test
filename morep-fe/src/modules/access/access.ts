import { ref } from "vue";
import type { Action, PermissionGrant, Resource } from "../../shared";
import { apiRequest } from "../../api/client";

// What the signed-in user may do, from GET /users/me/permissions. The API enforces every rule. The UI uses this only
// to show or hide controls.
export const grants = ref<PermissionGrant[]>([]);

export function can(resource: Resource, action: Action): boolean {
	return grants.value.some((grant) => grant.resource === resource && grant.actions.includes(action));
}

export async function loadGrants(): Promise<void> {
	grants.value = await apiRequest<PermissionGrant[]>("/users/me/permissions", { auth: true });
}

export function clearGrants(): void {
	grants.value = [];
}
