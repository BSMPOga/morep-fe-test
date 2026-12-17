import { MigrationInterface, QueryRunner } from "typeorm";

// Workflows (docs/modules/workflow.md): the workflow masters, the Workflow Action records, the document's creator and
// state. Replaces the built-in order approval: every company gets the states, actions and two order workflows that
// behave as its approval did, pending and rejected orders keep their state, and the approval columns go.

const STATES: [string, string | null][] = [
	["Draft", null],
	["Pending Approval", "Warning"],
	["Approved", "Success"],
	["Rejected", "Danger"],
	["Cancelled", "Inverse"],
];
const ACTIONS = ["Request Approval", "Approve", "Reject", "Submit", "Cancel", "Review"];
const ORDERS = [
	{ doctype: "Purchase Order", resource: "buying", table: "purchase_orders" },
	{ doctype: "Sales Order", resource: "selling", table: "sales_orders" },
] as const;

export class Workflow1764200000000 implements MigrationInterface {
	name = "Workflow1764200000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TABLE "workflow_states" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "style" character varying, CONSTRAINT "PK_d495dad7ebe116fb8f989f1e144" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_workflow_states_company_name" ON "workflow_states" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "workflow_action_masters" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_fbaed4b99167ff13309df23a1f6" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_workflow_action_masters_company_name" ON "workflow_action_masters" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "workflows" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "documentType" character varying NOT NULL, "isActive" boolean NOT NULL DEFAULT false, "sendEmailAlert" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_5b5757cc1cd86268019fef52e0c" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_workflows_company_document_type" ON "workflows" ("companyId", "documentType") `,
		);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "IDX_workflows_company_name" ON "workflows" ("companyId", "name") `,
		);
		await queryRunner.query(
			`CREATE TABLE "workflow_document_states" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "stateId" uuid NOT NULL, "docStatus" smallint NOT NULL DEFAULT '0', "allowEditRoleId" uuid NOT NULL, "sendEmail" boolean NOT NULL DEFAULT true, "message" text, CONSTRAINT "PK_d50449553c9ef594a4a13be298d" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_workflow_document_states_company_parent" ON "workflow_document_states" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "workflow_transitions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "parentId" uuid NOT NULL, "idx" integer NOT NULL, "stateId" uuid NOT NULL, "actionId" uuid NOT NULL, "nextStateId" uuid NOT NULL, "allowedRoleId" uuid NOT NULL, "allowSelfApproval" boolean NOT NULL DEFAULT true, "conditionField" character varying, "conditionOperator" character varying, "conditionValue" character varying, CONSTRAINT "PK_edda0b5bb7b13fc6681c56764af" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_workflow_transitions_company_parent" ON "workflow_transitions" ("companyId", "parentId") `,
		);
		await queryRunner.query(
			`CREATE TABLE "workflow_actions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "companyId" uuid NOT NULL, "documentId" uuid NOT NULL, "doctype" character varying NOT NULL, "stateId" uuid NOT NULL, "roleId" uuid NOT NULL, "status" character varying NOT NULL DEFAULT 'Open', "completedById" uuid, "completedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_94d8dabade2a0ee1185e2753272" PRIMARY KEY ("id"))`,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_workflow_actions_company_document" ON "workflow_actions" ("companyId", "documentId") `,
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_workflow_actions_company_role_status" ON "workflow_actions" ("companyId", "roleId", "status") `,
		);
		await queryRunner.query(`ALTER TABLE "documents" ADD "createdById" uuid`);
		await queryRunner.query(`ALTER TABLE "documents" ADD "workflowStateId" uuid`);
		await queryRunner.query(
			`ALTER TABLE "documents" ADD CONSTRAINT "FK_129be5647f7217471286e249c34" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "documents" ADD CONSTRAINT "FK_d5e3dcddb166adb24b22642b9b1" FOREIGN KEY ("workflowStateId") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_document_states" ADD CONSTRAINT "FK_2ef1088d0eeb773a05e67045346" FOREIGN KEY ("parentId") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_document_states" ADD CONSTRAINT "FK_cd764a121f70cc7c7cfc3682d09" FOREIGN KEY ("stateId") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_document_states" ADD CONSTRAINT "FK_085f9ecbea41e505ce7844af425" FOREIGN KEY ("allowEditRoleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" ADD CONSTRAINT "FK_c9dc48bbb1e0b10b2bc23aecd30" FOREIGN KEY ("parentId") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" ADD CONSTRAINT "FK_9fe76f16757fa46efe442e54e2c" FOREIGN KEY ("stateId") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" ADD CONSTRAINT "FK_1516772dfb410a835fa5711a3ac" FOREIGN KEY ("actionId") REFERENCES "workflow_action_masters"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" ADD CONSTRAINT "FK_360ae0f0a154ce65f6adfba1486" FOREIGN KEY ("nextStateId") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" ADD CONSTRAINT "FK_f2cfc132a6f952c443fa8e72ae1" FOREIGN KEY ("allowedRoleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_actions" ADD CONSTRAINT "FK_31bfe2e52be2784d99a01d5e3f7" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_actions" ADD CONSTRAINT "FK_f52fca476cb490241a1bd6b765f" FOREIGN KEY ("stateId") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_actions" ADD CONSTRAINT "FK_0ca68d1d7b9ea84689453506058" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_actions" ADD CONSTRAINT "FK_9035a361f48129d9e6f40a2078c" FOREIGN KEY ("completedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
		);

		// Each document's creator: who created it (or amended it into being), from the audit log.
		await queryRunner.query(
			`UPDATE documents d SET "createdById" = a."actorId"
			 FROM (SELECT DISTINCT ON ("companyId", "entityType", "entityId") "companyId", "entityType", "entityId", "actorId"
			       FROM audit_logs WHERE action IN ('create', 'amend') AND "actorId" IS NOT NULL
			       ORDER BY "companyId", "entityType", "entityId", id) a
			 WHERE a."companyId" = d."companyId" AND a."entityType" = d.doctype AND a."entityId" = d.name
			   AND EXISTS (SELECT 1 FROM users u WHERE u.id = a."actorId" AND u."companyId" = d."companyId")`,
		);

		const companies: { id: string; approval: string | null; amount: string | null }[] =
			await queryRunner.query(
				`SELECT c.id, p."salesOrderApproval" AS approval, p."salesOrderApprovalAmount"::text AS amount
			 FROM companies c LEFT JOIN company_preferences p ON p."companyId" = c.id`,
			);
		for (const company of companies) {
			await this.seedCompany(queryRunner, company.id, company.approval ?? "None", company.amount);
		}

		await queryRunner.query(`ALTER TABLE "purchase_orders" DROP COLUMN "approvalState"`);
		await queryRunner.query(`ALTER TABLE "sales_orders" DROP COLUMN "approvalState"`);
		await queryRunner.query(`ALTER TABLE "company_preferences" DROP COLUMN "salesOrderApproval"`);
		await queryRunner.query(`ALTER TABLE "company_preferences" DROP COLUMN "salesOrderApprovalAmount"`);
	}

	// The company's states, actions and order workflows, and its pending and rejected orders in their states.
	private async seedCompany(q: QueryRunner, companyId: string, approval: string, amount: string | null) {
		const states = new Map<string, string>();
		for (const [name, style] of STATES) {
			const [row] = await q.query(
				`INSERT INTO workflow_states ("companyId", name, style) VALUES ($1, $2, $3) RETURNING id`,
				[companyId, name, style],
			);
			states.set(name, row.id);
		}
		const actions = new Map<string, string>();
		for (const name of ACTIONS) {
			const [row] = await q.query(
				`INSERT INTO workflow_action_masters ("companyId", name) VALUES ($1, $2) RETURNING id`,
				[companyId, name],
			);
			actions.set(name, row.id);
		}
		const [system] = await q.query(
			`SELECT id FROM roles WHERE "companyId" = $1 AND name = 'System Manager'`,
			[companyId],
		);
		// A company without roles (made before roles existed) cannot hold a workflow; it keeps no approval.
		if (!system) return;

		for (const order of ORDERS) {
			const rolesWith = async (action: string): Promise<string[]> =>
				(
					await q.query(
						`SELECT DISTINCT r.id, r.name FROM roles r JOIN role_permissions p ON p."roleId" = r.id
						 WHERE r."companyId" = $1 AND r.name <> 'System Manager' AND p.resource = $2 AND p.action = $3
						 ORDER BY r.name`,
						[companyId, order.resource, action],
					)
				).map((row: { id: string }) => row.id);
			const approvers = await rolesWith("approve");
			const writers = await rolesWith("write");
			const approverIds = approvers.length ? approvers : [system.id];
			const writerIds = writers.length ? writers : [system.id];
			const editor = writers.find((id) => !approverIds.includes(id)) ?? writerIds[0];
			const isSales = order.doctype === "Sales Order";
			const active = !isSales || approval !== "None";
			// numeric(18,4) as text ("1500000.0000"): drop the zeros after the point only.
			const above =
				isSales && approval === "Above Amount" && amount
					? amount.includes(".")
						? amount.replace(/0+$/, "").replace(/\.$/, "")
						: amount
					: null;

			const [workflow] = await q.query(
				`INSERT INTO workflows ("companyId", name, "documentType", "isActive", "sendEmailAlert")
				 VALUES ($1, $2, $3, $4, true) RETURNING id`,
				[companyId, `${order.doctype} Approval`, order.doctype, active],
			);
			const rows: [string, number, string][] = [
				["Draft", 0, editor],
				["Pending Approval", 0, approverIds[0]],
				["Rejected", 0, editor],
				["Approved", 1, approverIds[0]],
			];
			for (const [idx, [name, docStatus, roleId]] of rows.entries()) {
				await q.query(
					`INSERT INTO workflow_document_states ("companyId", "parentId", idx, "stateId", "docStatus", "allowEditRoleId")
					 VALUES ($1, $2, $3, $4, $5, $6)`,
					[companyId, workflow.id, idx + 1, states.get(name), docStatus, roleId],
				);
			}
			const transitions: [string, string, string, string, string | null, string | null][] = [
				...["Draft", "Rejected"].flatMap((from) =>
					writerIds.map((roleId): [string, string, string, string, string | null, string | null] => [
						from,
						"Request Approval",
						"Pending Approval",
						roleId,
						above ? ">" : null,
						above,
					]),
				),
				...approverIds.flatMap((roleId): [string, string, string, string, null, null][] => [
					["Pending Approval", "Approve", "Approved", roleId, null, null],
					["Pending Approval", "Reject", "Rejected", roleId, null, null],
				]),
				...(above
					? writerIds.map((roleId): [string, string, string, string, string, string] => [
							"Draft",
							"Submit",
							"Approved",
							roleId,
							"<=",
							above,
						])
					: []),
			];
			for (const [idx, [from, action, to, roleId, operator, value]] of transitions.entries()) {
				await q.query(
					`INSERT INTO workflow_transitions ("companyId", "parentId", idx, "stateId", "actionId", "nextStateId",
					   "allowedRoleId", "conditionField", "conditionOperator", "conditionValue")
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
					[
						companyId,
						workflow.id,
						idx + 1,
						states.get(from),
						actions.get(action),
						states.get(to),
						roleId,
						operator ? "baseGrandTotal" : null,
						operator,
						value,
					],
				);
			}

			// Draft orders keep where approval had them; a pending one waits for the approvers.
			for (const state of ["Pending Approval", "Rejected"]) {
				await q.query(
					`UPDATE documents d SET "workflowStateId" = $1 FROM ${order.table} o
					 WHERE o.id = d.id AND d."companyId" = $2 AND d.docstatus = 0 AND o."approvalState" = $3`,
					[states.get(state), companyId, state],
				);
			}
			for (const roleId of approverIds) {
				await q.query(
					`INSERT INTO workflow_actions ("companyId", "documentId", doctype, "stateId", "roleId")
					 SELECT d."companyId", d.id, d.doctype, d."workflowStateId", $1 FROM documents d
					 WHERE d."companyId" = $2 AND d.doctype = $3 AND d.docstatus = 0 AND d."workflowStateId" = $4`,
					[roleId, companyId, order.doctype, states.get("Pending Approval")],
				);
			}
		}
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "company_preferences" ADD "salesOrderApprovalAmount" numeric(18,4)`);
		await queryRunner.query(
			`ALTER TABLE "company_preferences" ADD "salesOrderApproval" character varying NOT NULL DEFAULT 'None'`,
		);
		await queryRunner.query(
			`ALTER TABLE "sales_orders" ADD "approvalState" character varying NOT NULL DEFAULT 'Draft'`,
		);
		await queryRunner.query(
			`ALTER TABLE "purchase_orders" ADD "approvalState" character varying NOT NULL DEFAULT 'Draft'`,
		);
		// Back to the approval columns: submitted orders were approved, drafts keep a pending or rejected state.
		for (const order of ORDERS) {
			await queryRunner.query(
				`UPDATE ${order.table} o SET "approvalState" = CASE
				   WHEN d.docstatus > 0 THEN 'Approved'
				   WHEN s.name IN ('Pending Approval', 'Rejected') THEN s.name ELSE 'Draft' END
				 FROM documents d LEFT JOIN workflow_states s ON s.id = d."workflowStateId" WHERE d.id = o.id`,
			);
		}
		// The sales order preference from the company's Sales Order Approval workflow.
		await queryRunner.query(
			`INSERT INTO company_preferences ("companyId", "salesOrderApproval", "salesOrderApprovalAmount")
			 SELECT w."companyId",
			        CASE WHEN t."conditionValue" IS NULL THEN 'Always' ELSE 'Above Amount' END,
			        t."conditionValue"::numeric
			 FROM workflows w
			 LEFT JOIN LATERAL (SELECT "conditionValue" FROM workflow_transitions
			                    WHERE "parentId" = w.id AND "conditionOperator" = '>' LIMIT 1) t ON true
			 WHERE w.name = 'Sales Order Approval' AND w."isActive"
			 ON CONFLICT ("companyId") DO UPDATE
			   SET "salesOrderApproval" = EXCLUDED."salesOrderApproval",
			       "salesOrderApprovalAmount" = EXCLUDED."salesOrderApprovalAmount"`,
		);

		await queryRunner.query(
			`ALTER TABLE "workflow_actions" DROP CONSTRAINT "FK_9035a361f48129d9e6f40a2078c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_actions" DROP CONSTRAINT "FK_0ca68d1d7b9ea84689453506058"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_actions" DROP CONSTRAINT "FK_f52fca476cb490241a1bd6b765f"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_actions" DROP CONSTRAINT "FK_31bfe2e52be2784d99a01d5e3f7"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" DROP CONSTRAINT "FK_f2cfc132a6f952c443fa8e72ae1"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" DROP CONSTRAINT "FK_360ae0f0a154ce65f6adfba1486"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" DROP CONSTRAINT "FK_1516772dfb410a835fa5711a3ac"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" DROP CONSTRAINT "FK_9fe76f16757fa46efe442e54e2c"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_transitions" DROP CONSTRAINT "FK_c9dc48bbb1e0b10b2bc23aecd30"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_document_states" DROP CONSTRAINT "FK_085f9ecbea41e505ce7844af425"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_document_states" DROP CONSTRAINT "FK_cd764a121f70cc7c7cfc3682d09"`,
		);
		await queryRunner.query(
			`ALTER TABLE "workflow_document_states" DROP CONSTRAINT "FK_2ef1088d0eeb773a05e67045346"`,
		);
		await queryRunner.query(`ALTER TABLE "documents" DROP CONSTRAINT "FK_d5e3dcddb166adb24b22642b9b1"`);
		await queryRunner.query(`ALTER TABLE "documents" DROP CONSTRAINT "FK_129be5647f7217471286e249c34"`);
		await queryRunner.query(`ALTER TABLE "documents" DROP COLUMN "workflowStateId"`);
		await queryRunner.query(`ALTER TABLE "documents" DROP COLUMN "createdById"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflow_actions_company_role_status"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflow_actions_company_document"`);
		await queryRunner.query(`DROP TABLE "workflow_actions"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflow_transitions_company_parent"`);
		await queryRunner.query(`DROP TABLE "workflow_transitions"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflow_document_states_company_parent"`);
		await queryRunner.query(`DROP TABLE "workflow_document_states"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflows_company_name"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflows_company_document_type"`);
		await queryRunner.query(`DROP TABLE "workflows"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflow_action_masters_company_name"`);
		await queryRunner.query(`DROP TABLE "workflow_action_masters"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_workflow_states_company_name"`);
		await queryRunner.query(`DROP TABLE "workflow_states"`);
	}
}
