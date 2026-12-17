import { EntityManager, In, Not } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { documentPayloadSchemas } from "../../shared";
import { CustomDocType } from "../customization/entities/customization.entity";
import { Role } from "../roles/entities/role.entity";
import type { MasterRule } from "../setup/master-rules";
import {
	Workflow,
	WorkflowActionMaster,
	WorkflowDocumentState,
	WorkflowState,
	WorkflowTransition,
} from "./entities/workflow.entity";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const invalid = (message: string) => new BusinessRuleException(message);

// Doctypes a workflow can govern: the submittable documents of the document routes, and submittable custom DocTypes.
export const WORKFLOW_DOCTYPES = Object.keys(documentPayloadSchemas);

async function assertRoles(m: EntityManager, companyId: string, ids: string[]) {
	const unique = [...new Set(ids)];
	const found = await m.count(Role, { where: { companyId, id: In(unique) } });
	if (found !== unique.length) throw invalid("A role in the workflow does not exist");
}

// Frappe's checks on a workflow, restated: states and transitions that make sense for the docstatus they carry.
function checkShape(input: Row) {
	const states = input.states as Row[];
	const transitions = input.transitions as Row[];
	if (input.isActive && (!states.length || !transitions.length)) {
		throw invalid("Workflow must have at least one state and one transition");
	}
	const docStatusOf = new Map<string, number>();
	for (const [index, row] of states.entries()) {
		if (docStatusOf.has(row.stateId)) throw invalid(`Row ${index + 1}: the state is already in the workflow`);
		docStatusOf.set(row.stateId, row.docStatus);
	}
	if (states.length && states[0].docStatus !== 0) {
		throw invalid("The first state must be a draft state (Document Status 0): new documents start there");
	}
	for (const [index, row] of transitions.entries()) {
		const idx = index + 1;
		const from = docStatusOf.get(row.stateId);
		const to = docStatusOf.get(row.nextStateId);
		if (from === undefined || to === undefined) {
			throw invalid(`Transition row ${idx}: both states must be states of this workflow`);
		}
		if (from === 2) throw invalid(`Cannot change state of Cancelled Document. Transition row ${idx}`);
		if (from === 1 && to === 0) {
			throw invalid(`Submitted Document cannot be converted back to draft. Transition row ${idx}`);
		}
		if (from === 0 && to === 2) throw invalid(`Cannot cancel before submitting. See Transition ${idx}`);
		const parts = [row.conditionField, row.conditionOperator, row.conditionValue].filter((part) => part);
		if (parts.length !== 0 && parts.length !== 3) {
			throw invalid(`Transition row ${idx}: a condition needs a field, an operator and a value`);
		}
	}
}

export const workflowRules: Record<"Workflow" | "Workflow State" | "Workflow Action", MasterRule> = {
	"Workflow State": {
		entity: WorkflowState,
		name: (input) => input.workflowStateName,
		nameField: "workflowStateName",
	},

	"Workflow Action": {
		entity: WorkflowActionMaster,
		name: (input) => input.workflowActionName,
		nameField: "workflowActionName",
	},

	Workflow: {
		entity: Workflow,
		name: (input) => input.workflowName,
		nameField: "workflowName",
		children: {
			states: { entity: WorkflowDocumentState, links: { stateId: "Workflow State" } },
			transitions: {
				entity: WorkflowTransition,
				links: { stateId: "Workflow State", nextStateId: "Workflow State", actionId: "Workflow Action" },
			},
		},
		async validate({ m, company }, input) {
			const custom = await m.existsBy(CustomDocType, {
				companyId: company.id,
				name: input.documentType,
				isSubmittable: true,
			});
			if (!WORKFLOW_DOCTYPES.includes(input.documentType) && !custom) {
				throw invalid(`${input.documentType} is not a document a workflow can govern`);
			}
			checkShape(input);
			await assertRoles(m, company.id, [
				...(input.states as Row[]).map((row) => row.allowEditRoleId),
				...(input.transitions as Row[]).map((row) => row.allowedRoleId),
			]);
		},
		// One active workflow per doctype: activating this one retires the other.
		async afterSave({ m, company }, row) {
			if (!row.isActive) return;
			await m.update(
				Workflow,
				{ companyId: company.id, documentType: row.documentType, isActive: true, id: Not(row.id) },
				{ isActive: false },
			);
		},
	},
};
