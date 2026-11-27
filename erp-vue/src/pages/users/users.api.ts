import { apiRequest } from "../../api/client";

export interface UserRow extends Record<string, unknown> {
	id: string;
	firstName: string | null;
	lastName: string | null;
	// First and last name, or the email until the user has a name.
	fullName: string;
	email: string;
	verified: boolean;
	createdAt: string;
	roles: { id: string; name: string }[];
}

export interface RoleRow extends Record<string, unknown> {
	id: string;
	name: string;
	isSystem: boolean;
	createdAt: string;
	grants: import("../../shared").PermissionGrant[];
}

export const listUsers = () => apiRequest<UserRow[]>("/users", { auth: true });
export const listRoles = () => apiRequest<RoleRow[]>("/roles", { auth: true });
