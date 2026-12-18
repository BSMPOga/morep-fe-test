import { apiRequest, listParams } from "../../api/client";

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
	// Every role is a System Manager role inherited from a parent company.
	inherited: boolean;
}

export interface RoleRow extends Record<string, unknown> {
	id: string;
	name: string;
	isSystem: boolean;
	createdAt: string;
	grants: import("../../shared").PermissionGrant[];
}

export const listRoles = () => apiRequest<RoleRow[]>("/roles", { auth: true });
export const getUser = (id: string) =>
	apiRequest<UserRow>(`/users/${encodeURIComponent(id)}`, { auth: true });
export const getRole = (id: string) =>
	apiRequest<RoleRow>(`/roles/${encodeURIComponent(id)}`, { auth: true });

// One page of the users or roles list, filtered and sorted by the server.
type PageQuery = { offset?: number; limit?: number; order?: string; filters?: Record<string, string> };
export const pageUsers = (query: PageQuery) =>
	apiRequest<{ rows: UserRow[]; total: number }>(`/users/page?${listParams(query)}`, { auth: true });
export const pageRoles = (query: PageQuery) =>
	apiRequest<{ rows: RoleRow[]; total: number }>(`/roles/page?${listParams(query)}`, { auth: true });
