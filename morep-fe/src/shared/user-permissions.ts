import { z } from "zod";

// User permissions: the records of a master doctype a user may work with (docs/modules/user-permissions.md).
// The API and the web app share these; keep both copies the same.

const doctype = z.string().trim().min(1).max(140);

export const userPermissionSchema = z.object({
	userId: z.uuid(),
	allow: doctype,
	forValue: z.uuid(),
	applicableFor: doctype
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	isDefault: z.boolean().default(false),
	hideDescendants: z.boolean().default(false),
});
export type UserPermissionInput = z.infer<typeof userPermissionSchema>;

// One of the signed-in user's rows (GET /user-permissions/mine).
export interface MyUserPermission {
	allow: string;
	forValue: string;
	applicableFor: string | null;
	isDefault: boolean;
}

// The record a user's forms fill an empty required link of `doctype` with: the row marked default, else the only
// row (Frappe's rule). Rows for one doctype only (applicable for) are left out.
export function userDefault(rows: MyUserPermission[], doctype: string): string | null {
	const general = rows.filter((row) => row.allow === doctype && !row.applicableFor);
	return (
		(general.find((row) => row.isDefault) ?? (general.length === 1 ? general[0] : undefined))?.forValue ??
		null
	);
}
