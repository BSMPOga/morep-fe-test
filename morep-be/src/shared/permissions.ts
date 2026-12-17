import { personName } from "./auth";
import { z } from "zod";

// Modules a role can be granted on. Each business module is one resource.
export const RESOURCES = [
	"core",
	"setup",
	"buying",
	"selling",
	"assets",
	"stock",
	"manufacturing",
	"projects",
	"accounts",
] as const;
export type Resource = (typeof RESOURCES)[number];

// What a role can do on a resource.
export const ACTIONS = ["read", "create", "write", "submit", "cancel", "delete", "approve"] as const;
export type Action = (typeof ACTIONS)[number];

export interface PermissionGrant {
	resource: Resource;
	actions: Action[];
}

export const grantSchema = z.object({
	resource: z.enum(RESOURCES),
	actions: z.array(z.enum(ACTIONS)).min(1),
});

export const createRoleSchema = z.object({
	name: z.string().trim().min(1).max(60),
	grants: z.array(grantSchema),
});

export const setPermissionsSchema = z.object({
	grants: z.array(grantSchema),
});

export const inviteUserSchema = z.object({
	...personName,
	email: z.email().transform((value) => value.toLowerCase()),
	password: z.string().min(8),
	roleIds: z.array(z.uuid()).min(1),
});

// Adds a user who already belongs to a company in the same tree (docs/modules/multi-company.md).
export const addExistingUserSchema = z.object({
	email: z.email().transform((value) => value.toLowerCase()),
	roleIds: z.array(z.uuid()).min(1),
});

export const updateUserSchema = z.object(personName);

export const setUserRolesSchema = z.object({
	roleIds: z.array(z.uuid()).min(1),
});

export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type SetPermissionsInput = z.infer<typeof setPermissionsSchema>;
export type InviteUserInput = z.infer<typeof inviteUserSchema>;
export type AddExistingUserInput = z.infer<typeof addExistingUserSchema>;
export type SetUserRolesInput = z.infer<typeof setUserRolesSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
