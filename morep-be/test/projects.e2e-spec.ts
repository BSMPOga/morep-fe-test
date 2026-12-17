import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Projects: tasks and their rules, percent complete, activity rates and timesheets, project costing across timesheets,
// purchases, stock and sales, and billing a timesheet. Scenario numbers match docs/modules/projects.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const at = (time: string) => `${today()}T${time}`;

describe("projects (e2e)", () => {
	let app: INestApplication;
	let api: Api;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();
	const n = (value: unknown) => Number(value);

	const masters = (token: string, doctype: string) => ({
		create: (body: object) => http().post(`/masters/${doctype}`).set(auth(token)).send(body),
		update: (id: string, body: object) => http().put(`/masters/${doctype}/${id}`).set(auth(token)).send(body),
		get: (id: string) => http().get(`/masters/${doctype}/${id}`).set(auth(token)),
	});
	const master = async (token: string, doctype: string, body: object) =>
		(await masters(token, doctype).create(body).expect(200)).body as { id: string; name: string } & Record<
			string,
			unknown
		>;

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		action: (name: string, action: string) =>
			http().post(`/documents/${doctype}/${name}/${action}`).set(auth(token)).send({}),
		from: (source: string, name: string, body: object = {}) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send(body),
	});

	async function submitted(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return (await docs.submit(name).expect(200)).body;
	}

	// A company with an employee, a consulting activity (20 / 40 an hour), a customer and a project for it.
	async function setup() {
		const admin = await api.admin();
		const token = admin.token;
		const [warehouse, uom, group] = await Promise.all([
			api.ids(token, "Warehouse"),
			api.ids(token, "UOM"),
			api.ids(token, "Item Group"),
		]);
		const employee = await master(token, "Employee", { firstName: `Ada ${uniq()}` });
		const activity = await master(token, "Activity Type", {
			activityType: `Consulting ${uniq()}`,
			costingRate: "20",
			billingRate: "40",
		});
		const customer = await master(token, "Customer", { customerName: `Customer ${uniq()}` });
		const project = await master(token, "Project", {
			projectName: `Project ${uniq()}`,
			customerId: customer.id,
		});
		const item = (code: string, extra: object = {}) =>
			master(token, "Item", {
				itemCode: `${code}-${uniq()}`,
				itemGroupId: group("Products"),
				stockUomId: uom("Nos"),
				...extra,
			});
		return {
			admin,
			token,
			warehouse,
			employee,
			activity,
			customer,
			project,
			item,
			stores: warehouse("Stores"),
		};
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const log = (ctx: Ctx, from: string, to: string, extra: object = {}) => ({
		activityTypeId: ctx.activity.id,
		fromTime: at(from),
		toTime: at(to),
		...extra,
	});
	const timesheet = (ctx: Ctx, logs: object[], employeeId = ctx.employee.id) => ({
		employeeId,
		timeLogs: logs,
	});

	const projectOf = async (ctx: Ctx, id = ctx.project.id) =>
		(await masters(ctx.token, "Project").get(id).expect(200)).body;

	it("1. tasks: dates, progress, dependencies, parents, circles and overdue", async () => {
		const ctx = await setup();
		const tasks = masters(ctx.token, "Task");
		const base = { projectId: ctx.project.id };
		const dates = await tasks
			.create({ ...base, subject: "Bad", expStartDate: "2026-01-10", expEndDate: "2026-01-05" })
			.expect(400);
		expect(dates.body.message).toMatch(/can not be greater than 'Expected End Date'/);
		const progress = await tasks.create({ ...base, subject: "Bad", progress: "120" }).expect(400);
		expect(progress.body.message).toBe("Progress % for a task must be between 0 and 100.");

		const first = await master(ctx.token, "Task", { ...base, subject: "Design" });
		expect(first.name).toMatch(/^TASK-\d{4}-\d{5}$/);
		const second = await master(ctx.token, "Task", {
			...base,
			subject: "Build",
			dependsOn: [{ taskId: first.id }],
		});
		const blocked = await tasks.update(second.id, { status: "Completed" }).expect(400);
		expect(blocked.body.message).toMatch(/Cannot complete task .* as its dependent task .* is not completed/);

		const notGroup = await tasks.create({ ...base, subject: "Child", parentTaskId: first.id }).expect(400);
		expect(notGroup.body.message).toMatch(/must be a Group Task/);
		const other = await master(ctx.token, "Project", { projectName: `Other ${uniq()}` });
		const group = await master(ctx.token, "Task", { projectId: other.id, subject: "Phase", isGroup: true });
		const elsewhere = await tasks.create({ ...base, subject: "Child", parentTaskId: group.id }).expect(400);
		expect(elsewhere.body.message).toMatch(/is not in this task's project/);

		const circle = await tasks.update(first.id, { dependsOn: [{ taskId: second.id }] }).expect(400);
		expect(circle.body.message).toBe("Circular Reference Error");

		const late = await master(ctx.token, "Task", { ...base, subject: "Late", expEndDate: daysAgo(2) });
		expect((await tasks.get(late.id).expect(200)).body.overdue).toBe(true);
		await tasks.update(first.id, { status: "Completed" }).expect(200);
		await tasks.update(second.id, { status: "Completed" }).expect(200);
		expect((await tasks.get(second.id).expect(200)).body).toMatchObject({
			completedOn: today(),
			overdue: false,
		});
	});

	it("2. percent complete by completion, progress and weight; the project completes with its tasks", async () => {
		const ctx = await setup();
		const tasks = masters(ctx.token, "Task");
		const project = masters(ctx.token, "Project");
		const made: { id: string }[] = [];
		for (const [subject, weight] of [
			["A", "3"],
			["B", "1"],
			["C", "1"],
			["D", "1"],
		]) {
			made.push(await master(ctx.token, "Task", { projectId: ctx.project.id, subject, taskWeight: weight }));
		}
		await tasks.update(made[0].id, { status: "Completed" }).expect(200);
		await tasks.update(made[1].id, { status: "Completed" }).expect(200);
		expect(n((await projectOf(ctx)).percentComplete)).toBe(50);
		await tasks.update(made[1].id, { status: "Open", progress: "50" }).expect(200);
		await project.update(ctx.project.id, { percentCompleteMethod: "Task Progress" }).expect(200);
		expect(n((await projectOf(ctx)).percentComplete)).toBe(37.5);
		await project.update(ctx.project.id, { percentCompleteMethod: "Task Weight" }).expect(200);
		expect(n((await projectOf(ctx)).percentComplete)).toBe(58.33);
		const early = await project.update(ctx.project.id, { status: "Completed" }).expect(400);
		expect(early.body.message).toMatch(/is only 58.33% complete/);

		for (const task of made.slice(1)) await tasks.update(task.id, { status: "Completed" }).expect(200);
		expect(await projectOf(ctx)).toMatchObject({ status: "Completed" });
		expect(n((await projectOf(ctx)).percentComplete)).toBe(100);
		await tasks.update(made[3].id, { status: "Working" }).expect(200);
		expect(await projectOf(ctx)).toMatchObject({ status: "Open" });
	});

	it("3. rates come from the employee's cost, the default cost, then the activity type; time may not overlap", async () => {
		const ctx = await setup();
		await master(ctx.token, "Activity Cost", {
			activityTypeId: ctx.activity.id,
			costingRate: "25",
			billingRate: "50",
		});
		await master(ctx.token, "Activity Cost", {
			activityTypeId: ctx.activity.id,
			employeeId: ctx.employee.id,
			costingRate: "30",
			billingRate: "60",
		});
		const twice = await masters(ctx.token, "Activity Cost")
			.create({ activityTypeId: ctx.activity.id, employeeId: ctx.employee.id, costingRate: "1" })
			.expect(400);
		expect(twice.body.message).toMatch(/Activity Cost exists for this Employee/);

		const sheet = await submitted(
			ctx.token,
			"Timesheet",
			timesheet(ctx, [log(ctx, "09:00", "11:30", { isBillable: true }), log(ctx, "12:00", "13:00")]),
		);
		expect(sheet.payload.timeLogs[0]).toMatchObject({
			hours: "2.5",
			billingRate: "60",
			billingAmount: "150",
		});
		expect(sheet.payload.timeLogs[1]).toMatchObject({ billingAmount: "0", costingAmount: "30" });
		expect(sheet.payload).toMatchObject({
			totalHours: "3.5",
			totalBillableAmount: "150",
			totalCostingAmount: "105",
		});

		const other = await master(ctx.token, "Employee", { firstName: `Bob ${uniq()}` });
		const defaults = await submitted(
			ctx.token,
			"Timesheet",
			timesheet(ctx, [log(ctx, "09:00", "10:00")], other.id),
		);
		expect(defaults.payload.timeLogs[0]).toMatchObject({ costingRate: "25", billingRate: "50" });

		const sheets = doc(ctx.token, "Timesheet");
		const name = await sheets.create();
		const overlap = await sheets.save(name, timesheet(ctx, [log(ctx, "10:00", "10:30")])).expect(400);
		expect(overlap.body.message).toMatch(/is overlapping with TS-\d{4}-\d{5}/);
		const cancelled = await master(ctx.token, "Task", {
			projectId: ctx.project.id,
			subject: "Dropped",
			status: "Cancelled",
		});
		const refused = await sheets
			.save(name, timesheet(ctx, [log(ctx, "14:00", "15:00", { taskId: cancelled.id })]))
			.expect(400);
		expect(refused.body.message).toMatch(/Cannot log time against cancelled Tasks/);
	});

	it("4. project costing adds up timesheets, purchases, consumed stock and sales", async () => {
		const ctx = await setup();
		await submitted(
			ctx.token,
			"Timesheet",
			timesheet(ctx, [
				log(ctx, "09:00", "11:30", {
					isBillable: true,
					projectId: ctx.project.id,
					costingRate: "30",
					billingRate: "60",
				}),
			]),
		);
		const supplier = await master(ctx.token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		const service = await ctx.item("SVC", { isStockItem: false });
		await submitted(ctx.token, "Purchase Invoice", {
			supplierId: supplier.id,
			postingDate: today(),
			items: [{ itemId: service.id, qty: "1", rate: "200", projectId: ctx.project.id }],
		});
		const stuff = await ctx.item("STUFF");
		await submitted(ctx.token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [{ itemId: stuff.id, tWarehouseId: ctx.stores, qty: "12", basicRate: "10" }],
		});
		await submitted(ctx.token, "Stock Entry", {
			purpose: "Material Issue",
			postingDate: today(),
			projectId: ctx.project.id,
			items: [{ itemId: stuff.id, sWarehouseId: ctx.stores, qty: "10" }],
		});
		// A work order of the project: its manufacture turns materials into goods, which costs the project nothing.
		const made = await ctx.item("MADE");
		const bom = await submitted(ctx.token, "BOM", {
			itemId: made.id,
			quantity: "1",
			items: [{ itemId: stuff.id, qty: "1" }],
		});
		const order = await submitted(ctx.token, "Work Order", {
			productionItemId: made.id,
			bomId: bom.id,
			qty: "2",
			sourceWarehouseId: ctx.stores,
			wipWarehouseId: ctx.warehouse("Work In Progress"),
			fgWarehouseId: ctx.warehouse("Finished Goods"),
			plannedStartDate: today(),
			projectId: ctx.project.id,
		});
		for (const purpose of ["Material Transfer for Manufacture", "Manufacture"]) {
			const entry = (
				await doc(ctx.token, "Stock Entry").from("Work Order", order.name, { purpose }).expect(200)
			).body;
			expect(entry.payload.projectId).toBe(ctx.project.id);
			await doc(ctx.token, "Stock Entry").submit(entry.name).expect(200);
		}
		await submitted(ctx.token, "Sales Order", {
			customerId: ctx.customer.id,
			transactionDate: today(),
			deliveryDate: today(),
			projectId: ctx.project.id,
			items: [{ itemId: service.id, qty: "1", rate: "1000" }],
		});
		const invoice = await submitted(ctx.token, "Sales Invoice", {
			customerId: ctx.customer.id,
			postingDate: today(),
			projectId: ctx.project.id,
			items: [{ itemId: service.id, qty: "1", rate: "800" }],
		});
		const costs = await projectOf(ctx);
		expect(
			[
				costs.totalCostingAmount,
				costs.totalBillableAmount,
				costs.totalPurchaseCost,
				costs.totalConsumedMaterialCost,
				costs.totalSalesAmount,
				costs.totalBilledAmount,
				costs.grossMargin,
				costs.perGrossMargin,
				costs.actualTime,
			].map(n),
		).toEqual([75, 150, 200, 100, 1000, 800, 425, 53.13, 2.5]);
		await doc(ctx.token, "Sales Invoice").cancel(invoice.name).expect(200);
		expect(n((await projectOf(ctx)).totalBilledAmount)).toBe(0);
	});

	it("5. a sales invoice bills a timesheet once; a billed timesheet cannot be cancelled", async () => {
		const ctx = await setup();
		const sheet = await submitted(
			ctx.token,
			"Timesheet",
			timesheet(ctx, [
				log(ctx, "09:00", "11:30", { isBillable: true, projectId: ctx.project.id, billingRate: "60" }),
			]),
		);
		const service = await ctx.item("SVC", { isStockItem: false });
		const invoices = doc(ctx.token, "Sales Invoice");
		expect((await invoices.from("Timesheet", sheet.name).expect(400)).body.message).toBe(
			"Choose the service item to bill",
		);
		const made = (await invoices.from("Timesheet", sheet.name, { itemId: service.id }).expect(200)).body;
		expect(made.payload).toMatchObject({ customerId: ctx.customer.id, projectId: ctx.project.id });
		expect(made.payload.items[0]).toMatchObject({ qty: "2.5", rate: "60", timesheetId: sheet.id });
		await invoices.submit(made.name).expect(200);
		expect((await doc(ctx.token, "Timesheet").get(sheet.name).expect(200)).body.payload).toMatchObject({
			status: "Billed",
			totalBilledAmount: "150",
		});
		const again = await invoices.from("Timesheet", sheet.name, { itemId: service.id }).expect(400);
		expect(again.body.message).toBe("Invoice already created for all billing hours");
		const refused = await doc(ctx.token, "Timesheet").cancel(sheet.name).expect(400);
		expect(refused.body.message).toMatch(/Sales Invoice .* bills it/);
		await invoices.cancel(made.name).expect(200);
		expect((await doc(ctx.token, "Timesheet").get(sheet.name).expect(200)).body.payload.status).toBe(
			"Submitted",
		);
	});

	it("6. permissions: a Projects User submits timesheets; a Stock User cannot read projects", async () => {
		const ctx = await setup();
		const user = (await api.invite(ctx.token, [ctx.admin.roleId("Projects User")])).token;
		await submitted(user, "Timesheet", timesheet(ctx, [log(ctx, "08:00", "09:00")]));
		const keeper = (await api.invite(ctx.token, [ctx.admin.roleId("Stock User")])).token;
		await masters(keeper, "Project").get(ctx.project.id).expect(403);
	});

	it("7. isolation: company B cannot see A's projects, tasks or timesheets, nor log time on them", async () => {
		const a = await setup();
		const b = await setup();
		const task = await master(a.token, "Task", { projectId: a.project.id, subject: "Secret" });
		const sheet = await submitted(
			a.token,
			"Timesheet",
			timesheet(a, [log(a, "09:00", "10:00", { projectId: a.project.id })]),
		);
		await masters(b.token, "Project").get(a.project.id).expect(404);
		await masters(b.token, "Task").get(task.id).expect(404);
		await doc(b.token, "Timesheet").get(sheet.name).expect(404);
		const sheets = doc(b.token, "Timesheet");
		const name = await sheets.create();
		const foreignProject = await sheets
			.save(name, timesheet(b, [log(b, "09:00", "10:00", { projectId: a.project.id })]))
			.expect(400);
		expect(foreignProject.body.message).toMatch(/Project does not exist/);
		const foreignTask = await sheets
			.save(name, timesheet(b, [log(b, "09:00", "10:00", { taskId: task.id })]))
			.expect(400);
		expect(foreignTask.body.message).toMatch(/Task does not exist/);
		expect(n((await projectOf(b)).totalCostingAmount)).toBe(0);
	});
});
