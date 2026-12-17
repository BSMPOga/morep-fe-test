import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import Decimal from "decimal.js";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { conditionHolds } from "../src/shared";
import { Api, auth, uniq } from "./support/api";

// Workflows: configurable approval on submittable documents. Scenario numbers match docs/modules/workflow.md.
const today = () => new Date().toISOString().slice(0, 10);

describe("workflow (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let db: DataSource;
	let mail: MailService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		mail = app.get(MailService);
		api = new Api(app, mail);
		db = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();

	async function setup() {
		const admin = await api.admin();
		const [account, warehouse, state, action, flow] = await Promise.all([
			api.ids(admin.token, "Account"),
			api.ids(admin.token, "Warehouse"),
			api.ids(admin.token, "Workflow State"),
			api.ids(admin.token, "Workflow Action"),
			api.ids(admin.token, "Workflow"),
		]);
		const supplier = (
			await http()
				.post("/masters/Supplier")
				.set(auth(admin.token))
				.send({ supplierName: `Supplier ${uniq()}` })
				.expect(200)
		).body.id as string;
		const customer = (
			await http()
				.post("/masters/Customer")
				.set(auth(admin.token))
				.send({ customerName: `Customer ${uniq()}` })
				.expect(200)
		).body.id as string;
		const item = await api.stockItem(admin.token);
		return { admin, token: admin.token, account, warehouse, state, action, flow, supplier, customer, item };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		info: (name: string) => http().get(`/documents/${doctype}/${name}/workflow`).set(auth(token)),
		step: (name: string, action: string) =>
			http().post(`/documents/${doctype}/${name}/workflow`).set(auth(token)).send({ action }),
	});

	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return name;
	}

	const purchaseOrder = (ctx: Ctx, qty = "10") => ({
		supplierId: ctx.supplier,
		transactionDate: today(),
		scheduleDate: today(),
		items: [{ itemId: ctx.item.id, qty, rate: "50", warehouseId: ctx.warehouse("Stores") }],
	});
	const salesOrder = (ctx: Ctx, qty: string) => ({
		customerId: ctx.customer,
		transactionDate: today(),
		deliveryDate: today(),
		items: [{ itemId: ctx.item.id, qty, rate: "50", warehouseId: ctx.warehouse("Stores") }],
	});
	const journal = (ctx: Ctx) => ({
		postingDate: today(),
		lines: [
			{ accountId: ctx.account("Cash"), debit: "100" },
			{ accountId: ctx.account("Sales"), credit: "100" },
		],
	});

	const actionNames = async (token: string, doctype: string, name: string) =>
		((await doc(token, doctype).info(name).expect(200)).body.actions as { action: string }[]).map(
			(row) => row.action,
		);
	const inbox = async (token: string) =>
		(await http().get("/workflow/actions").set(auth(token)).expect(200)).body as {
			name: string;
			state: string;
		}[];

	// The Journal Entry workflow of scenario 4: Draft -> Approve -> Approved -> Cancel -> Cancelled, all by the
	// Accounts Manager, who may not approve their own entry.
	const journalWorkflow = (ctx: Ctx, extra: object = {}) => {
		const manager = ctx.admin.roleId("Accounts Manager");
		return {
			workflowName: `JE ${uniq()}`,
			documentType: "Journal Entry",
			isActive: true,
			states: [
				{ stateId: ctx.state("Draft"), docStatus: 0, allowEditRoleId: manager },
				{ stateId: ctx.state("Approved"), docStatus: 1, allowEditRoleId: manager },
				{ stateId: ctx.state("Cancelled"), docStatus: 2, allowEditRoleId: manager },
			],
			transitions: [
				{
					stateId: ctx.state("Draft"),
					actionId: ctx.action("Approve"),
					nextStateId: ctx.state("Approved"),
					allowedRoleId: manager,
					allowSelfApproval: false,
				},
				{
					stateId: ctx.state("Approved"),
					actionId: ctx.action("Cancel"),
					nextStateId: ctx.state("Cancelled"),
					allowedRoleId: manager,
				},
			],
			...extra,
		};
	};

	it("1. a purchase order is submitted by the Purchase Manager's approval", async () => {
		const ctx = await setup();
		const user = await api.invite(ctx.token, [ctx.admin.roleId("Purchase User")]);
		const manager = await api.invite(ctx.token, [ctx.admin.roleId("Purchase Manager")]);
		const asUser = doc(user.token, "Purchase Order");

		const name = await draft(user.token, "Purchase Order", purchaseOrder(ctx));
		const info = (await asUser.info(name).expect(200)).body;
		expect(info).toMatchObject({ state: { name: "Draft" }, submitByWorkflow: true, canEdit: true });
		// The System Manager passes every role's transition, but sees each action once.
		expect(await actionNames(ctx.token, "Purchase Order", name)).toEqual(["Request Approval"]);
		expect((await asUser.submit(name).expect(400)).body.message).toBe(
			"You cannot submit this document from workflow state Draft",
		);
		expect((await asUser.step(name, "Request Approval").expect(200)).body.workflowState.name).toBe(
			"Pending Approval",
		);
		expect(await actionNames(user.token, "Purchase Order", name)).toEqual([]);
		expect(await actionNames(manager.token, "Purchase Order", name)).toEqual(["Approve", "Reject"]);

		const approved = await doc(manager.token, "Purchase Order").step(name, "Approve").expect(200);
		expect(approved.body).toMatchObject({ docstatus: 1, workflowState: { name: "Approved" } });
		expect(approved.body.payload.status).toBe("To Receive and Bill");
	});

	it("2. a rejected order is changed and sent for approval again", async () => {
		const ctx = await setup();
		const user = await api.invite(ctx.token, [ctx.admin.roleId("Purchase User")]);
		const manager = await api.invite(ctx.token, [ctx.admin.roleId("Purchase Manager")]);
		const asUser = doc(user.token, "Purchase Order");

		const name = await draft(user.token, "Purchase Order", purchaseOrder(ctx));
		await asUser.step(name, "Request Approval").expect(200);
		expect((await asUser.save(name, purchaseOrder(ctx, "5")).expect(400)).body.message).toBe(
			"You cannot edit this document in workflow state Pending Approval",
		);
		const rejected = await doc(manager.token, "Purchase Order").step(name, "Reject").expect(200);
		expect(rejected.body).toMatchObject({ docstatus: 0, workflowState: { name: "Rejected" } });
		await asUser.save(name, purchaseOrder(ctx, "5")).expect(200);
		await asUser.step(name, "Request Approval").expect(200);
	});

	it("3. sales orders need approval only above the workflow's amount", async () => {
		const ctx = await setup();
		const user = await api.invite(ctx.token, [ctx.admin.roleId("Sales User")]);
		const manager = await api.invite(ctx.token, [ctx.admin.roleId("Sales Manager")]);
		const flowId = ctx.flow("Sales Order Approval");
		const flow = (await http().get(`/masters/Workflow/${flowId}`).set(auth(ctx.token)).expect(200)).body;
		const limit = (conditionOperator: string) => ({
			conditionField: "baseGrandTotal",
			conditionOperator,
			conditionValue: "1000",
		});
		const request = ctx.action("Request Approval");
		const writers = new Set<string>(
			flow.transitions
				.filter((row: { actionId: string }) => row.actionId === request)
				.map((row: { allowedRoleId: string }) => row.allowedRoleId),
		);
		await http()
			.put(`/masters/Workflow/${flowId}`)
			.set(auth(ctx.token))
			.send({
				isActive: true,
				transitions: [
					...flow.transitions.map((row: { actionId: string }) =>
						row.actionId === request ? { ...row, ...limit(">") } : row,
					),
					...[...writers].map((allowedRoleId) => ({
						stateId: ctx.state("Draft"),
						actionId: ctx.action("Submit"),
						nextStateId: ctx.state("Approved"),
						allowedRoleId,
						...limit("<="),
					})),
				],
			})
			.expect(200);
		const asUser = doc(user.token, "Sales Order");

		const small = await draft(user.token, "Sales Order", salesOrder(ctx, "10"));
		expect(await actionNames(user.token, "Sales Order", small)).toEqual(["Submit"]);
		expect((await asUser.submit(small).expect(200)).body.workflowState.name).toBe("Approved");

		const large = await draft(user.token, "Sales Order", salesOrder(ctx, "40"));
		expect(await actionNames(user.token, "Sales Order", large)).toEqual(["Request Approval"]);
		await asUser.submit(large).expect(400);
		await asUser.step(large, "Request Approval").expect(200);
		const approved = await doc(manager.token, "Sales Order").step(large, "Approve").expect(200);
		expect(approved.body.docstatus).toBe(1);
	});

	it("4. a workflow of your own: no self-approval, and cancelling through the workflow", async () => {
		const ctx = await setup();
		await http().post("/masters/Workflow").set(auth(ctx.token)).send(journalWorkflow(ctx)).expect(200);
		const first = await api.invite(ctx.token, [ctx.admin.roleId("Accounts Manager")]);
		const second = await api.invite(ctx.token, [ctx.admin.roleId("Accounts Manager")]);
		const clerk = await api.invite(ctx.token, [ctx.admin.roleId("Accounts User")]);

		const name = await draft(first.token, "Journal Entry", journal(ctx));
		expect(await actionNames(first.token, "Journal Entry", name)).toEqual([]);
		await doc(first.token, "Journal Entry").step(name, "Approve").expect(400);
		const approved = await doc(second.token, "Journal Entry").step(name, "Approve").expect(200);
		expect(approved.body.docstatus).toBe(1);
		const posted = async () =>
			(await db.query(
				`SELECT SUM(debit)::float AS debit, SUM(credit)::float AS credit FROM gl_entries
				 WHERE "companyId" = $1 AND "voucherNo" = $2`,
				[ctx.admin.companyId, name],
			)) as { debit: number; credit: number }[];
		expect(await posted()).toEqual([{ debit: 100, credit: 100 }]);

		const refused = await doc(clerk.token, "Journal Entry").cancel(name);
		expect([400, 403]).toContain(refused.status);
		const cancelled = await doc(second.token, "Journal Entry").step(name, "Cancel").expect(200);
		expect(cancelled.body).toMatchObject({ docstatus: 2, workflowState: { name: "Cancelled" } });
		const [balance] = await db.query(
			`SELECT COALESCE(SUM(debit - credit), 0)::float AS net FROM gl_entries
			 WHERE "companyId" = $1 AND "voucherNo" = $2 AND "accountId" = $3`,
			[ctx.admin.companyId, name, ctx.account("Cash")],
		);
		expect(balance.net).toBe(0);
	});

	it("5. workflow rules", async () => {
		const ctx = await setup();
		const save = (body: object) => http().post("/masters/Workflow").set(auth(ctx.token)).send(body);
		const base = journalWorkflow(ctx);
		const transition = (from: string, to: string) => ({
			transitions: [
				...base.transitions,
				{
					stateId: ctx.state(from),
					actionId: ctx.action("Review"),
					nextStateId: ctx.state(to),
					allowedRoleId: ctx.admin.roleId("Accounts Manager"),
				},
			],
		});
		expect(
			(await save(journalWorkflow(ctx, transition("Cancelled", "Draft"))).expect(400)).body.message,
		).toMatch(/Cannot change state of Cancelled Document/);
		expect(
			(await save(journalWorkflow(ctx, transition("Approved", "Draft"))).expect(400)).body.message,
		).toMatch(/Submitted Document cannot be converted back to draft/);
		expect(
			(await save(journalWorkflow(ctx, transition("Draft", "Cancelled"))).expect(400)).body.message,
		).toMatch(/Cannot cancel before submitting/);
		expect(
			(await save(journalWorkflow(ctx, { states: [...base.states].reverse() })).expect(400)).body.message,
		).toMatch(/first state must be a draft state/);

		const one = (await save(journalWorkflow(ctx)).expect(200)).body.id;
		const two = (await save(journalWorkflow(ctx)).expect(200)).body.id;
		const active = async (id: string) =>
			(await http().get(`/masters/Workflow/${id}`).set(auth(ctx.token)).expect(200)).body.isActive;
		expect([await active(one), await active(two)]).toEqual([false, true]);

		await http().put(`/masters/Workflow/${two}`).set(auth(ctx.token)).send({ isActive: false }).expect(200);
		const entry = await draft(ctx.token, "Journal Entry", journal(ctx));
		expect((await doc(ctx.token, "Journal Entry").info(entry).expect(200)).body.state).toBeNull();
		await doc(ctx.token, "Journal Entry").submit(entry).expect(200);
	});

	it("6. the approvers' inbox and email", async () => {
		const ctx = await setup();
		const user = await api.invite(ctx.token, [ctx.admin.roleId("Purchase User")]);
		const manager = await api.invite(ctx.token, [ctx.admin.roleId("Purchase Manager")]);
		const asUser = doc(user.token, "Purchase Order");
		const asManager = doc(manager.token, "Purchase Order");
		const records = async (name: string) =>
			(await db.query(
				`SELECT a.status, s.name AS state FROM workflow_actions a
				 JOIN documents d ON d.id = a."documentId" JOIN workflow_states s ON s.id = a."stateId"
				 WHERE a."companyId" = $1 AND d.name = $2 AND d.doctype = 'Purchase Order' ORDER BY a."createdAt", a.status`,
				[ctx.admin.companyId, name],
			)) as { status: string; state: string }[];

		const name = await draft(user.token, "Purchase Order", purchaseOrder(ctx));
		const before = mail.sent.length;
		await asUser.step(name, "Request Approval").expect(200);
		expect((await inbox(manager.token)).map((row) => row.name)).toContain(name);
		expect((await inbox(user.token)).map((row) => row.name)).not.toContain(name);
		expect(
			mail.sent
				.slice(before)
				.some((m) => m.to === manager.email && m.subject === `Purchase Order ${name} is Pending Approval`),
		).toBe(true);

		await asManager.step(name, "Reject").expect(200);
		await asUser.step(name, "Request Approval").expect(200);
		expect(await records(name)).toEqual(
			expect.arrayContaining([
				{ status: "Completed", state: "Pending Approval" },
				{ status: "Open", state: "Pending Approval" },
			]),
		);
		expect((await records(name)).filter((row) => row.status === "Open")).toHaveLength(1);

		await asManager.step(name, "Approve").expect(200);
		expect((await records(name)).every((row) => row.status === "Completed")).toBe(true);
		expect((await inbox(manager.token)).map((row) => row.name)).not.toContain(name);
	});

	it("7. conditions compare numbers as decimals and fail on a missing field", () => {
		const above = {
			conditionField: "baseGrandTotal",
			conditionOperator: ">",
			conditionValue: "999.99",
		} as const;
		expect(conditionHolds(above, { baseGrandTotal: "1000" })).toBe(true);
		expect(conditionHolds(above, { baseGrandTotal: new Decimal("1000") })).toBe(true);
		expect(conditionHolds(above, { baseGrandTotal: "999.99" })).toBe(false);
		expect(conditionHolds(above, {})).toBe(false);
		expect(conditionHolds({ conditionField: null, conditionOperator: null, conditionValue: null }, {})).toBe(
			true,
		);
	});

	it("8. company isolation", async () => {
		const a = await setup();
		const b = await setup();
		const name = await draft(a.token, "Purchase Order", purchaseOrder(a));
		await doc(a.token, "Purchase Order").step(name, "Request Approval").expect(200);

		await doc(b.token, "Purchase Order").info(name).expect(404);
		await doc(b.token, "Purchase Order").step(name, "Approve").expect(404);
		await http()
			.get(`/masters/Workflow/${a.flow("Purchase Order Approval")}`)
			.set(auth(b.token))
			.expect(404);
		expect((await inbox(b.token)).map((row) => row.name)).not.toContain(name);
		const [leak] = await db.query(
			`SELECT COUNT(*)::int AS n FROM workflow_actions w JOIN documents d ON d.id = w."documentId"
			 WHERE w."companyId" = $1 AND d."companyId" = $2`,
			[b.admin.companyId, a.admin.companyId],
		);
		expect(leak.n).toBe(0);
	});
});
