import { EntityManager } from "typeorm";
import type { Resource } from "../../shared";
import { Role } from "../roles/entities/role.entity";
import { RolePermission } from "../roles/entities/role-permission.entity";
import { SYSTEM_MANAGER } from "../roles/default-roles";
import {
	Workflow,
	WorkflowActionMaster,
	WorkflowDocumentState,
	WorkflowState,
	WorkflowTransition,
} from "./entities/workflow.entity";

// What every company starts with (docs/modules/workflow.md). The migration seeds existing companies the same way.
export const DEFAULT_WORKFLOW_STATES: [string, string | null][] = [
	["Draft", null],
	["Pending Approval", "Warning"],
	["Approved", "Success"],
	["Rejected", "Danger"],
	["Cancelled", "Inverse"],
];
export const DEFAULT_WORKFLOW_ACTIONS = [
	"Request Approval",
	"Approve",
	"Reject",
	"Submit",
	"Cancel",
	"Review",
];

// How a company's sales orders were approved before workflows: the old preference.
export type SalesOrderApproval = { mode: "None" | "Always" } | { mode: "Above Amount"; amount: string };

// Roles (not System Manager, which holds every workflow role) granted an action on a resource, by name.
async function rolesWith(m: EntityManager, companyId: string, resource: Resource, action: string) {
	return m
		.createQueryBuilder(Role, "r")
		.innerJoin(RolePermission, "p", "p.roleId = r.id")
		.where("r.companyId = :companyId AND r.name <> :system", { companyId, system: SYSTEM_MANAGER })
		.andWhere("p.resource = :resource AND p.action = :action", { resource, action })
		.orderBy("r.name")
		.getMany();
}

// Seeds the states, actions and both order workflows. Run after the company's roles exist.
export async function seedWorkflows(
	m: EntityManager,
	companyId: string,
	sales: SalesOrderApproval = { mode: "None" },
) {
	const states = new Map<string, string>();
	for (const [name, style] of DEFAULT_WORKFLOW_STATES) {
		states.set(name, (await m.save(m.create(WorkflowState, { companyId, name, style }))).id);
	}
	const actions = new Map<string, string>();
	for (const name of DEFAULT_WORKFLOW_ACTIONS) {
		actions.set(name, (await m.save(m.create(WorkflowActionMaster, { companyId, name }))).id);
	}
	const system = await m.findOneByOrFail(Role, { companyId, name: SYSTEM_MANAGER });

	await orderWorkflow(m, companyId, states, actions, system, "Purchase Order", "buying", true, null);
	await orderWorkflow(
		m,
		companyId,
		states,
		actions,
		system,
		"Sales Order",
		"selling",
		sales.mode !== "None",
		sales.mode === "Above Amount" ? sales.amount : null,
	);
}

// The approval workflow the built-in approval had: whoever may write requests approval, whoever may approve approves or
// rejects. Above an amount, smaller orders are submitted straight away.
async function orderWorkflow(
	m: EntityManager,
	companyId: string,
	states: Map<string, string>,
	actions: Map<string, string>,
	system: Role,
	doctype: "Purchase Order" | "Sales Order",
	resource: Resource,
	isActive: boolean,
	aboveAmount: string | null,
) {
	const approvers = await rolesWith(m, companyId, resource, "approve");
	const writers = await rolesWith(m, companyId, resource, "write");
	const approverIds = approvers.length ? approvers.map((role) => role.id) : [system.id];
	const writerIds = writers.length ? writers.map((role) => role.id) : [system.id];
	// Drafts are edited by the writers who do not approve (Purchase User), else any writer.
	const editor = writers.find((role) => !approverIds.includes(role.id))?.id ?? writerIds[0];

	const workflow = await m.save(
		m.create(Workflow, {
			companyId,
			name: `${doctype} Approval`,
			documentType: doctype,
			isActive,
			sendEmailAlert: true,
		}),
	);
	const state = (name: string) => states.get(name) as string;
	const action = (name: string) => actions.get(name) as string;
	const rows: [string, number, string][] = [
		["Draft", 0, editor],
		["Pending Approval", 0, approverIds[0]],
		["Rejected", 0, editor],
		["Approved", 1, approverIds[0]],
	];
	await m.insert(
		WorkflowDocumentState,
		rows.map(([name, docStatus, roleId], idx) => ({
			companyId,
			parentId: workflow.id,
			idx: idx + 1,
			stateId: state(name),
			docStatus,
			allowEditRoleId: roleId,
			sendEmail: true,
			message: null,
		})),
	);

	const above = aboveAmount
		? { conditionField: "baseGrandTotal", conditionOperator: ">", conditionValue: aboveAmount }
		: {};
	const upTo = aboveAmount
		? { conditionField: "baseGrandTotal", conditionOperator: "<=", conditionValue: aboveAmount }
		: null;
	const transitions: Partial<WorkflowTransition>[] = [
		...["Draft", "Rejected"].flatMap((from) =>
			writerIds.map((roleId) => ({
				stateId: state(from),
				actionId: action("Request Approval"),
				nextStateId: state("Pending Approval"),
				allowedRoleId: roleId,
				...above,
			})),
		),
		...approverIds.flatMap((roleId) => [
			{
				stateId: state("Pending Approval"),
				actionId: action("Approve"),
				nextStateId: state("Approved"),
				allowedRoleId: roleId,
			},
			{
				stateId: state("Pending Approval"),
				actionId: action("Reject"),
				nextStateId: state("Rejected"),
				allowedRoleId: roleId,
			},
		]),
		...(upTo
			? writerIds.map((roleId) => ({
					stateId: state("Draft"),
					actionId: action("Submit"),
					nextStateId: state("Approved"),
					allowedRoleId: roleId,
					...upTo,
				}))
			: []),
	];
	await m.insert(
		WorkflowTransition,
		transitions.map((row, idx) => ({
			conditionField: null,
			conditionOperator: null,
			conditionValue: null,
			allowSelfApproval: true,
			...row,
			companyId,
			parentId: workflow.id,
			idx: idx + 1,
		})),
	);
}
