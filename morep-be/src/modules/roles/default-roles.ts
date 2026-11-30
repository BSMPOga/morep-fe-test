import { ACTIONS, type Action, type PermissionGrant, type Resource, RESOURCES } from "../../shared";

// ERPNext's default roles, with the same names. Each company gets these when it registers.
// Edit a role with PUT /roles/:id/permissions. System Manager is fixed.
const FULL: Action[] = [...ACTIONS];
const VIEW: Action[] = ["read"];
// ERPNext's Purchase User and Accounts User submit and cancel their own documents; approving is for managers.
const SUBMIT: Action[] = ["read", "create", "write", "submit", "cancel"];

export interface DefaultRole {
	name: string;
	system?: boolean;
	grants: PermissionGrant[];
}

const grant = (resource: Resource, actions: Action[]): PermissionGrant => ({ resource, actions });

export const DEFAULT_ROLES: DefaultRole[] = [
	{
		name: "System Manager",
		system: true,
		grants: RESOURCES.map((resource) => grant(resource, FULL)),
	},
	{
		name: "Accounts Manager",
		grants: [
			grant("accounts", FULL),
			grant("assets", FULL),
			grant("setup", VIEW),
			grant("buying", VIEW),
			grant("selling", VIEW),
		],
	},
	{
		name: "Accounts User",
		// ERPNext's Accounts User keeps the asset register.
		grants: [grant("accounts", SUBMIT), grant("assets", SUBMIT), grant("setup", VIEW)],
	},
	{
		name: "Stock Manager",
		grants: [
			grant("stock", FULL),
			grant("setup", VIEW),
			grant("buying", VIEW),
			grant("selling", VIEW),
			grant("manufacturing", VIEW),
		],
	},
	{
		name: "Stock User",
		// ERPNext's Stock User submits and cancels stock entries, receipts and delivery notes.
		grants: [grant("stock", SUBMIT), grant("setup", VIEW)],
	},
	{
		name: "Sales Manager",
		grants: [grant("selling", FULL), grant("accounts", VIEW), grant("setup", VIEW)],
	},
	{
		name: "Sales User",
		grants: [grant("selling", [...SUBMIT, "delete"]), grant("accounts", VIEW), grant("setup", VIEW)],
	},
	{
		name: "Purchase Manager",
		// Stock read: material requests are stock documents that purchase orders order.
		grants: [grant("buying", FULL), grant("accounts", VIEW), grant("setup", VIEW), grant("stock", VIEW)],
	},
	{
		name: "Purchase User",
		grants: [
			grant("buying", [...SUBMIT, "delete"]),
			grant("accounts", VIEW),
			grant("setup", VIEW),
			grant("stock", VIEW),
		],
	},
	{
		name: "Manufacturing Manager",
		// Work orders move stock through stock entries, which are stock documents.
		grants: [grant("manufacturing", FULL), grant("stock", SUBMIT), grant("setup", VIEW)],
	},
	{
		name: "Manufacturing User",
		// ERPNext's Manufacturing User submits work orders, job cards and their stock entries.
		grants: [grant("manufacturing", SUBMIT), grant("stock", SUBMIT), grant("setup", VIEW)],
	},
	{
		name: "Projects Manager",
		grants: [grant("projects", FULL), grant("setup", VIEW)],
	},
	{
		name: "Projects User",
		// ERPNext's Projects User submits and cancels timesheets.
		grants: [grant("projects", SUBMIT), grant("setup", VIEW)],
	},
	{
		name: "Asset Manager",
		grants: [grant("assets", FULL), grant("accounts", VIEW), grant("setup", VIEW)],
	},
];

export const SYSTEM_MANAGER = "System Manager";
