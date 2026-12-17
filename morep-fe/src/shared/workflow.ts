import Decimal from "decimal.js";
import { z } from "zod";

// Workflows: states a submittable document moves through, the actions that move it and who may take them.
// The API and the web app share these; keep both copies the same.

export const WORKFLOW_STATE_STYLES = [
	"",
	"Primary",
	"Info",
	"Success",
	"Warning",
	"Danger",
	"Inverse",
] as const;
export const WORKFLOW_OPERATORS = ["=", "!=", ">", "<", ">=", "<="] as const;
export type WorkflowOperator = (typeof WORKFLOW_OPERATORS)[number];
// A state's docstatus: 0 draft, 1 submitted, 2 cancelled.
export const WORKFLOW_DOCSTATUSES = [0, 1, 2] as const;

const name = z.string().trim().min(1).max(140);
const id = z.uuid();
const blank = z
	.string()
	.trim()
	.max(140)
	.nullish()
	.transform((value) => value || null);

export const workflowStateSchema = z.object({
	workflowStateName: name,
	style: z
		.enum(WORKFLOW_STATE_STYLES)
		.nullish()
		.transform((value) => value || null),
});

export const workflowActionSchema = z.object({
	workflowActionName: name,
});

export const workflowSchema = z.object({
	workflowName: name,
	documentType: name,
	isActive: z.boolean().default(false),
	sendEmailAlert: z.boolean().default(false),
	states: z.array(
		z.object({
			stateId: id,
			docStatus: z.coerce.number().pipe(z.union(WORKFLOW_DOCSTATUSES.map((value) => z.literal(value)))),
			allowEditRoleId: id,
			sendEmail: z.boolean().default(true),
			message: z
				.string()
				.trim()
				.max(500)
				.nullish()
				.transform((value) => value || null),
		}),
	),
	transitions: z.array(
		z.object({
			stateId: id,
			actionId: id,
			nextStateId: id,
			allowedRoleId: id,
			allowSelfApproval: z.boolean().default(true),
			conditionField: blank,
			conditionOperator: z
				.enum(WORKFLOW_OPERATORS)
				.nullish()
				.or(z.literal(""))
				.transform((value) => value || null),
			conditionValue: blank,
		}),
	),
});
export type WorkflowInput = z.infer<typeof workflowSchema>;

export const workflowApplySchema = z.object({ action: name });

export interface WorkflowCondition {
	conditionField: string | null;
	conditionOperator: WorkflowOperator | null;
	conditionValue: string | null;
}

// A number, a numeric string or a Decimal (the API's money columns) as a Decimal; anything else null.
const numeric = (value: unknown): Decimal | null => {
	if (value === null || value === undefined || typeof value === "boolean" || typeof value === "object") {
		if (!Decimal.isDecimal(value)) return null;
	}
	const text = String(value).trim();
	return /^-?\d+(\.\d+)?$/.test(text) ? new Decimal(text) : null;
};

// Whether a transition's condition holds on a document's body. No condition always holds; a field the body does not
// have never does. Two numbers compare as decimals ("1000" > "999.99"), anything else as text.
export function conditionHolds(condition: WorkflowCondition, body: Record<string, unknown>): boolean {
	const { conditionField: field, conditionOperator: operator, conditionValue: expected } = condition;
	if (!field || !operator) return true;
	const actual = body[field];
	if (actual === undefined || actual === null) return false;
	const left = numeric(actual);
	const right = numeric(expected);
	const order =
		left && right
			? left.comparedTo(right)
			: String(actual).localeCompare(String(expected ?? ""), undefined, { sensitivity: "accent" });
	switch (operator) {
		case "=":
			return order === 0;
		case "!=":
			return order !== 0;
		case ">":
			return order > 0;
		case "<":
			return order < 0;
		case ">=":
			return order >= 0;
		case "<=":
			return order <= 0;
	}
}
