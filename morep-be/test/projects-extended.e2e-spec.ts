import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Projects (extended): templates and types, users and updates, user timesheets, timesheets on invoices, expense
// claims, timesheet-based salary slips, the project dimension and the reports. Scenario numbers match
// docs/modules/projects-extended.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

describe("projects extended (e2e)", () => {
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
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- response bodies are read loosely in tests
	type Body = Record<string, any>;

	const master = async (token: string, doctype: string, body: object) => {
		const res = await http().post(`/masters/${doctype}`).set(auth(token)).send(body);
		if (res.status !== 200) throw new Error(`${doctype}: ${res.body.message}`);
		return res.body as Body;
	};
	const getMaster = async (token: string, doctype: string, id: string) =>
		(await http().get(`/masters/${doctype}/${id}`).set(auth(token)).expect(200)).body as Body;

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		action: (name: string, action: string, body: object = {}) =>
			http().post(`/documents/${doctype}/${name}/${action}`).set(auth(token)).send(body),
	});

	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		const saved = await docs.save(name, body);
		if (saved.status !== 200) throw new Error(`${doctype} save: ${saved.body.message}`);
		return saved.body as Body;
	}

	async function submitted(token: string, doctype: string, body: object) {
		const made = await draft(token, doctype, body);
		const done = await doc(token, doctype).submit(made.name);
		if (done.status !== 200) throw new Error(`${doctype} submit: ${done.body.message}`);
		return done.body as Body;
	}

	const refused = async (request: PromiseLike<{ status: number; body: { message: string } }>) => {
		const res = await request;
		expect(res.status).toBe(400);
		return res.body.message;
	};

	async function setup() {
		const admin = await api.admin();
		const token = admin.token;
		const [account, group, uom] = await Promise.all([
			api.ids(token, "Account"),
			api.ids(token, "Item Group"),
			api.ids(token, "UOM"),
		]);
		const customer = await master(token, "Customer", { customerName: `Customer ${uniq()}` });
		const employee = await master(token, "Employee", { firstName: "Grace", lastName: `Hopper ${uniq()}` });
		const activity = await master(token, "Activity Type", {
			activityType: `Consulting ${uniq()}`,
			costingRate: "10",
			billingRate: "50",
		});
		const project = await master(token, "Project", {
			projectName: `Project ${uniq()}`,
			customerId: customer.id,
		});
		const service = await master(token, "Item", {
			itemCode: `SVC-${uniq()}`,
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			isStockItem: false,
		});
		return { admin, token, account, customer, employee, activity, project, service };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	// A log of `hours` hours `daysBack` days ago, starting at the given hour.
	const log = (ctx: Ctx, hours: number, extra: object = {}, daysBack = 1, startHour = 9) => {
		const start = new Date(`${daysAgo(daysBack)}T${String(startHour).padStart(2, "0")}:00:00Z`);
		return {
			activityTypeId: ctx.activity.id,
			fromTime: start.toISOString(),
			toTime: new Date(start.getTime() + hours * 3600000).toISOString(),
			projectId: ctx.project.id,
			isBillable: true,
			...extra,
		};
	};

	const userId = async (ctx: Ctx, email: string) =>
		((await http().get("/users").set(auth(ctx.token)).expect(200)).body as Body[]).find(
			(user) => user.email === email,
		)!.id as string;

	it("1. a project made from a template gets its dated, dependent tasks and its type", async () => {
		const ctx = await setup();
		const type = await master(ctx.token, "Project Type", { projectType: `Internal ${uniq()}` });
		const template = await master(ctx.token, "Project Template", {
			templateName: `Build ${uniq()}`,
			projectTypeId: type.id,
			tasks: [
				{ subject: "Design", start: 0, duration: 5 },
				{ subject: "Build", start: 5, duration: 10, dependsOnRow: 1 },
				{ subject: "Test", start: 15, duration: 5, dependsOnRow: 2 },
			],
		});
		const project = await master(ctx.token, "Project", {
			projectName: `Templated ${uniq()}`,
			expectedStartDate: "2026-01-01",
			projectTemplateId: template.id,
		});
		expect(project.projectTypeId).toBe(type.id);
		const tasks = ((await http().get("/masters/Task").set(auth(ctx.token)).expect(200)).body as Body[])
			.filter((task) => task.projectId === project.id)
			.sort((a, b) => a.expStartDate.localeCompare(b.expStartDate));
		expect(tasks.map((task) => [task.subject, task.expStartDate, task.expEndDate])).toEqual([
			["Design", "2026-01-01", "2026-01-06"],
			["Build", "2026-01-06", "2026-01-16"],
			["Test", "2026-01-16", "2026-01-21"],
		]);
		const build = await getMaster(ctx.token, "Task", tasks[1].id);
		expect(build.dependsOn.map((row: Body) => row.taskId)).toEqual([tasks[0].id]);
		const bad = await http()
			.post("/masters/Project Template")
			.set(auth(ctx.token))
			.send({ templateName: `Bad ${uniq()}`, tasks: [{ subject: "A", dependsOnRow: 2 }, { subject: "B" }] })
			.expect(400);
		expect(bad.body.message).toBe("Row 1: a task can only depend on an earlier row");
	});

	it("2. a task of a type takes the type's weight", async () => {
		const ctx = await setup();
		const type = await master(ctx.token, "Task Type", { taskType: `Review ${uniq()}`, weight: "3" });
		const task = await master(ctx.token, "Task", {
			subject: "Check",
			projectId: ctx.project.id,
			taskTypeId: type.id,
		});
		expect(task.taskWeight).toBe("3");
	});

	it("3. project users are asked for an update and each reports only their own progress", async () => {
		const ctx = await setup();
		const role = ctx.admin.roleId("Projects User");
		const ada = await api.invite(ctx.token, [role]);
		const bob = await api.invite(ctx.token, [role]);
		const [adaId, bobId] = [await userId(ctx, ada.email), await userId(ctx, bob.email)];
		await http().post(`/projects/${ctx.project.id}/request-update`).set(auth(ctx.token)).expect(400);
		await http()
			.put(`/masters/Project/${ctx.project.id}`)
			.set(auth(ctx.token))
			.send({ users: [{ userId: adaId }, { userId: bobId }], message: "How is it going?" })
			.expect(200);
		const before = mail.sent.length;
		const update = (
			await http().post(`/projects/${ctx.project.id}/request-update`).set(auth(ctx.token)).expect(200)
		).body as Body;
		const asked = mail.sent.slice(before).filter((message) => message.subject.includes(ctx.project.name));
		expect(asked.map((message) => message.to).sort()).toEqual([ada.email, bob.email].sort());
		const saved = await getMaster(ctx.token, "Project Update", update.id);
		const rows = saved.users.map((row: Body) => ({ userId: row.userId, progress: row.progress }));
		expect(rows).toHaveLength(2);
		const mine = rows.map((row: Body) => (row.userId === adaId ? { ...row, progress: "Design done" } : row));
		await http()
			.put(`/masters/Project Update/${update.id}`)
			.set(auth(ada.token))
			.send({ users: mine })
			.expect(200);
		const theirs = rows.map((row: Body) => ({ ...row, progress: "Everything done" }));
		const blocked = await http()
			.put(`/masters/Project Update/${update.id}`)
			.set(auth(ada.token))
			.send({ users: theirs })
			.expect(400);
		expect(blocked.body.message).toBe(`Only ${bob.email} can change their own progress`);
	});

	it("4. a user's timesheet without an employee is costed from the activity type", async () => {
		const ctx = await setup();
		const member = await api.invite(ctx.token, [ctx.admin.roleId("Projects User")]);
		const id = await userId(ctx, member.email);
		const sheet = await draft(ctx.token, "Timesheet", { userId: id, timeLogs: [log(ctx, 2)] });
		expect(sheet.payload).toMatchObject({ employeeId: null, userId: id, totalCostingAmount: "20" });
		const sheets = doc(ctx.token, "Timesheet");
		const again = await sheets.create();
		expect(await refused(sheets.save(again, { userId: id, timeLogs: [log(ctx, 1, {}, 1, 10)] }))).toMatch(
			/is overlapping with/,
		);
		expect(await refused(sheets.save(again, { timeLogs: [log(ctx, 1)] }))).toBe(
			"Set the Employee or the User whose time this is",
		);
	});

	it("5. an invoice bills timesheet logs fetched for its customer; they cannot be billed twice", async () => {
		const ctx = await setup();
		const sheet = await submitted(ctx.token, "Timesheet", {
			employeeId: ctx.employee.id,
			timeLogs: [log(ctx, 2), log(ctx, 3, {}, 1, 13)],
		});
		const billable = async () =>
			(
				await http()
					.get(`/projects/billable-timesheets?customerId=${ctx.customer.id}`)
					.set(auth(ctx.token))
					.expect(200)
			).body as Body[];
		const logs = await billable();
		expect(logs.map((row) => [row.timesheet, row.billingHours, row.billingAmount])).toEqual([
			[sheet.name, "2", "100"],
			[sheet.name, "3", "150"],
		]);
		const invoice = (extra: object = {}) => ({
			customerId: ctx.customer.id,
			postingDate: today(),
			projectId: ctx.project.id,
			items: [{ itemId: ctx.service.id, qty: "1", rate: "100" }],
			timesheets: [{ timesheetLogId: logs[0].timesheetLogId }],
			...extra,
		});
		const billed = await submitted(ctx.token, "Sales Invoice", invoice());
		expect(billed.payload.timesheets[0]).toMatchObject({ timesheetId: sheet.id, billingAmount: "100" });
		expect((await billable()).map((row) => row.billingAmount)).toEqual(["150"]);
		const invoices = doc(ctx.token, "Sales Invoice");
		const twice = await invoices.create();
		expect(await refused(invoices.save(twice, invoice()))).toMatch(/row 1 is already billed/);
		await invoices.cancel(billed.name).expect(200);
		expect(await billable()).toHaveLength(2);
	});

	it("6. an approved expense claim posts to its project; once paid it cannot be cancelled", async () => {
		const ctx = await setup();
		const travel = await master(ctx.token, "Expense Claim Type", {
			expenseType: `Travel ${uniq()}`,
			defaultAccountId: ctx.account("Travel Expenses"),
		});
		const claim = (status: string, amount = "300", sanctionedAmount: string | null = "250") => ({
			employeeId: ctx.employee.id,
			postingDate: today(),
			approvalStatus: status,
			expenses: [
				{
					expenseDate: today(),
					expenseTypeId: travel.id,
					amount,
					sanctionedAmount,
					projectId: ctx.project.id,
				},
			],
		});
		const claims = doc(ctx.token, "Expense Claim");
		const over = await claims.create();
		expect(await refused(claims.save(over, claim("Approved", "100", "150")))).toBe(
			"Sanctioned Amount cannot be greater than Claim Amount in Row 1.",
		);
		expect(await refused(claims.submit((await draft(ctx.token, "Expense Claim", claim("Draft"))).name))).toBe(
			"Approval Status must be 'Approved' or 'Rejected'",
		);
		const approved = await submitted(ctx.token, "Expense Claim", claim("Approved"));
		expect(approved.payload).toMatchObject({
			status: "Unpaid",
			totalClaimedAmount: "300",
			totalSanctionedAmount: "250",
		});
		const rows = await db.query(
			`SELECT a.name AS account, g.debit::text AS debit, g.credit::text AS credit, g."projectId"
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 ORDER BY a.name`,
			[ctx.admin.companyId, approved.name],
		);
		expect(rows).toEqual([
			{ account: "Creditors", debit: "0.0000", credit: "250.0000", projectId: null },
			{ account: "Travel Expenses", debit: "250.0000", credit: "0.0000", projectId: ctx.project.id },
		]);
		const paid = (
			await claims
				.action(approved.name, "pay", { postingDate: today(), paidFromId: ctx.account("Cash") })
				.expect(200)
		).body;
		expect(paid.payload.status).toBe("Paid");
		expect(paid.result.journalEntry).toMatch(/^Journal Entry-/);
		expect(await refused(claims.cancel(approved.name))).toMatch(/it has been paid/);
		const rejected = await submitted(ctx.token, "Expense Claim", claim("Rejected"));
		expect(rejected.payload.status).toBe("Rejected");
		const [{ n }] = await db.query(
			`SELECT COUNT(*)::int AS n FROM gl_entries WHERE "companyId" = $1 AND "voucherNo" = $2`,
			[ctx.admin.companyId, rejected.name],
		);
		expect(n).toBe(0);
		expect((await getMaster(ctx.token, "Project", ctx.project.id)).totalExpenseClaim).toBe("250");
	});

	it("7. a salary slip pays the period's timesheet hours at an hour rate, less deductions", async () => {
		const ctx = await setup();
		await submitted(ctx.token, "Timesheet", { employeeId: ctx.employee.id, timeLogs: [log(ctx, 3, {}, 3)] });
		await submitted(ctx.token, "Timesheet", { employeeId: ctx.employee.id, timeLogs: [log(ctx, 5, {}, 2)] });
		const slip = {
			employeeId: ctx.employee.id,
			postingDate: today(),
			startDate: daysAgo(10),
			endDate: today(),
			hourRate: "20",
			salaryAccountId: ctx.account("Salary"),
			payableAccountId: ctx.account("Payroll Payable"),
			deductions: [{ description: "Tax", amount: "10" }],
		};
		const paid = await submitted(ctx.token, "Salary Slip", slip);
		expect(paid.payload).toMatchObject({
			totalWorkingHours: "8",
			grossPay: "160",
			totalDeduction: "10",
			netPay: "150",
		});
		expect(paid.payload.timesheets).toHaveLength(2);
		const rows = await db.query(
			`SELECT a.name AS account, SUM(g.debit)::text AS debit, SUM(g.credit)::text AS credit
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 GROUP BY a.name ORDER BY a.name`,
			[ctx.admin.companyId, paid.name],
		);
		expect(rows).toEqual([
			{ account: "Payroll Payable", debit: "0.0000", credit: "160.0000" },
			{ account: "Salary", debit: "160.0000", credit: "0.0000" },
		]);
		const slips = doc(ctx.token, "Salary Slip");
		const second = await slips.create();
		expect(await refused(slips.save(second, slip))).toMatch(/No timesheets of .* to pay/);
		await slips.cancel(paid.name).expect(200);
		await slips.save(second, slip).expect(200);
	});

	it("8. GL rows carry the project, and the reports filter by it", async () => {
		const ctx = await setup();
		await submitted(ctx.token, "Journal Entry", {
			postingDate: today(),
			lines: [
				{ accountId: ctx.account("Office Rent"), debit: "40", projectId: ctx.project.id },
				{ accountId: ctx.account("Cash"), credit: "40" },
			],
		});
		const sold = await submitted(ctx.token, "Sales Invoice", {
			customerId: ctx.customer.id,
			postingDate: today(),
			projectId: ctx.project.id,
			items: [{ itemId: ctx.service.id, qty: "1", rate: "100" }],
		});
		await submitted(ctx.token, "Sales Invoice", {
			customerId: ctx.customer.id,
			postingDate: today(),
			items: [{ itemId: ctx.service.id, qty: "1", rate: "999" }],
		});
		const ledger = (
			await http()
				.get(`/accounts/general-ledger?projectId=${ctx.project.id}&fromDate=${today()}&toDate=${today()}`)
				.set(auth(ctx.token))
				.expect(200)
		).body;
		const vouchers = [...new Set((ledger.rows as Body[]).map((row) => row.voucherNo))];
		expect(vouchers).toHaveLength(2);
		expect(vouchers).toContain(sold.name);
		const statement = (
			await http()
				.get(`/accounts/profit-and-loss?projectId=${ctx.project.id}&fromDate=${today()}&toDate=${today()}`)
				.set(auth(ctx.token))
				.expect(200)
		).body;
		expect(statement.netProfit.total).toBe("60.00");
	});

	it("9. the project reports count tasks, delays and timesheet hours", async () => {
		const ctx = await setup();
		await master(ctx.token, "Task", { subject: "Late", projectId: ctx.project.id, expEndDate: daysAgo(4) });
		await master(ctx.token, "Task", { subject: "Done", projectId: ctx.project.id, status: "Completed" });
		await submitted(ctx.token, "Timesheet", {
			employeeId: ctx.employee.id,
			timeLogs: [log(ctx, 2), log(ctx, 1, {}, 1, 13)],
		});
		const report = async (name: string, query = "") =>
			(await http().get(`/projects/reports/${name}${query}`).set(auth(ctx.token)).expect(200)).body as Body[];
		const summary = (await report("project-summary")).find((row) => row.projectId === ctx.project.id)!;
		expect(summary).toMatchObject({
			totalTasks: 2,
			completedTasks: 1,
			overdueTasks: 1,
			percentComplete: "50",
		});
		expect(
			(await report("delayed-tasks-summary", `?projectId=${ctx.project.id}`)).map((row) => [
				row.subject,
				row.delay,
			]),
		).toEqual([["Late", 4]]);
		const daily = await report("daily-timesheet-summary", `?fromDate=${daysAgo(1)}&toDate=${today()}`);
		expect(daily.map((row) => row.hours)).toEqual(["2", "1"]);
		const billing = await report("timesheet-billing-summary", `?fromDate=${daysAgo(1)}`);
		expect(billing).toEqual([
			expect.objectContaining({
				project: ctx.project.name,
				hours: "3",
				billingHours: "3",
				billingAmount: "150",
			}),
		]);
		await http().get("/projects/reports/nothing").set(auth(ctx.token)).expect(404);
	});

	it("10. company B cannot see A's claims and slips or use A's template", async () => {
		const a = await setup();
		const b = await setup();
		const travel = await master(a.token, "Expense Claim Type", {
			expenseType: `Travel ${uniq()}`,
			defaultAccountId: a.account("Travel Expenses"),
		});
		const claim = await draft(a.token, "Expense Claim", {
			employeeId: a.employee.id,
			postingDate: today(),
			expenses: [{ expenseDate: today(), expenseTypeId: travel.id, amount: "5" }],
		});
		await doc(b.token, "Expense Claim").get(claim.name).expect(404);
		const template = await master(a.token, "Project Template", {
			templateName: `T ${uniq()}`,
			tasks: [{ subject: "A" }],
		});
		const theirs = await http()
			.post("/masters/Project")
			.set(auth(b.token))
			.send({ projectName: `P ${uniq()}`, projectTemplateId: template.id })
			.expect(400);
		expect(theirs.body.message).toMatch(/Project Template does not exist/);
		await http().get(`/projects/reports/project-summary`).set(auth(b.token)).expect(200);
	});
});
