import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import type { ReportFields, ReportResult, SavedReport } from "../src/shared";
import { Api, auth, uniq } from "./support/api";

// The Report Builder and saved reports. Scenario numbers match docs/modules/report-builder.md.
const today = () => new Date().toISOString().slice(0, 10);

describe("report builder (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let db: DataSource;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
		db = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();

	async function setup() {
		const admin = await api.admin();
		const [warehouse, account] = await Promise.all([
			api.ids(admin.token, "Warehouse"),
			api.ids(admin.token, "Account"),
		]);
		const [item, other] = [await api.stockItem(admin.token), await api.stockItem(admin.token)];
		const customer = async (name: string) =>
			(await http().post("/masters/Customer").set(auth(admin.token)).send({ customerName: name }).expect(200))
				.body as { id: string; name: string };
		const [acme, beta] = [await customer(`Acme ${uniq()}`), await customer(`Beta ${uniq()}`)];
		return { admin, token: admin.token, warehouse, account, item, other, acme, beta };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	async function user(ctx: Ctx, roles: string[]) {
		const invited = await api.invite(
			ctx.token,
			roles.map((role) => ctx.admin.roleId(role)),
		);
		const [row] = await db.query(`SELECT id FROM users WHERE email = $1`, [invited.email]);
		return { ...invited, id: row.id as string };
	}

	// A submitted sales order: lines of [item id, qty, rate].
	async function order(ctx: Ctx, customerId: string, lines: [string, string, string][], custom: object = {}) {
		const body = {
			customerId,
			transactionDate: today(),
			deliveryDate: today(),
			items: lines.map(([itemId, qty, rate]) => ({
				itemId,
				qty,
				rate,
				warehouseId: ctx.warehouse("Stores"),
			})),
			custom,
		};
		const name = (await http().post("/documents/Sales Order").set(auth(ctx.token)).expect(200)).body
			.name as string;
		await http().put(`/documents/Sales Order/${name}`).set(auth(ctx.token)).send(body).expect(200);
		await http().post(`/documents/Sales Order/${name}/submit`).set(auth(ctx.token)).expect(200);
		return name;
	}

	const run = (token: string, doctype: string, body: object) =>
		http().post(`/reports/doctypes/${doctype}/run`).set(auth(token)).send(body);
	const rows = async (token: string, doctype: string, body: object) =>
		((await run(token, doctype, body).expect(200)).body as ReportResult).rows;
	const refused = async (token: string, doctype: string, body: object) =>
		(await run(token, doctype, body).expect(400)).body.message as string;
	const save = (token: string, body: object) => http().post("/reports").set(auth(token)).send(body);
	const list = async (token: string) =>
		((await http().get("/reports").set(auth(token)).expect(200)).body as SavedReport[]).map((r) => r.name);

	// Three orders: Acme 2 x 100 + 1 x 50 (PO-1), Acme 1 x 30, Beta 1 x 400 (PO-3).
	async function orders(ctx: Ctx) {
		await http()
			.post("/masters/Custom Field")
			.set(auth(ctx.token))
			.send({ doctype: "Sales Order", label: "PO Ref", fieldtype: "Data" })
			.expect(200);
		const first = await order(
			ctx,
			ctx.acme.id,
			[
				[ctx.item.id, "2", "100"],
				[ctx.other.id, "1", "50"],
			],
			{ po_ref: "PO-1" },
		);
		const second = await order(ctx, ctx.acme.id, [[ctx.item.id, "1", "30"]]);
		const third = await order(ctx, ctx.beta.id, [[ctx.item.id, "1", "400"]], { po_ref: "PO-3" });
		return [first, second, third];
	}

	it("1. columns, link names and child rows", async () => {
		const ctx = await setup();
		const [first, second, third] = await orders(ctx);
		const fields = (await http().get("/reports/doctypes/Sales Order/fields").set(auth(ctx.token)).expect(200))
			.body as ReportFields;
		expect(fields.fields.map((f) => f.key)).toEqual(
			expect.arrayContaining(["name", "docstatus", "customer", "grandTotal", "custom.po_ref"]),
		);
		expect(fields.fields.find((f) => f.key === "customer")).toEqual({
			key: "customer",
			label: "Customer",
			type: "link",
		});
		expect(fields.tables.find((t) => t.key === "items")?.fields.map((f) => f.key)).toEqual(
			expect.arrayContaining(["items.item", "items.qty", "items.rate"]),
		);

		const result = (
			await run(ctx.token, "Sales Order", {
				columns: ["name", "customer", "grandTotal", "custom.po_ref"],
				sort: { field: "name", order: "asc" },
			}).expect(200)
		).body as ReportResult;
		expect(result.total).toBe(3);
		expect(result.columns.map((c) => c.label)).toEqual(["Name", "Customer", "Grand Total", "PO Ref"]);
		expect(result.rows.map((r) => [r.name, r.customer, Number(r.grandTotal), r["custom.po_ref"]])).toEqual([
			[first, ctx.acme.name, 250, "PO-1"],
			[second, ctx.acme.name, 30, null],
			[third, ctx.beta.name, 400, "PO-3"],
		]);

		const lines = await rows(ctx.token, "Sales Order", {
			columns: ["name", "items.item", "items.qty"],
			sort: { field: "name", order: "asc" },
		});
		expect(lines.map((r) => [r.name, r["items.item"], Number(r["items.qty"])])).toEqual([
			[first, ctx.item.code, 2],
			[first, ctx.other.code, 1],
			[second, ctx.item.code, 1],
			[third, ctx.item.code, 1],
		]);
	});

	it("2. filters and sort", async () => {
		const ctx = await setup();
		const [first, second, third] = await orders(ctx);
		const names = async (filters: object[], sort?: object) =>
			(await rows(ctx.token, "Sales Order", { columns: ["name"], filters, sort })).map((r) => r.name);
		expect(
			await names([{ field: "grandTotal", operator: ">", value: "100" }], {
				field: "grandTotal",
				order: "desc",
			}),
		).toEqual([third, first]);
		expect(new Set(await names([{ field: "customer", operator: "=", value: ctx.acme.name }]))).toEqual(
			new Set([first, second]),
		);
		expect(await names([{ field: "docstatus", operator: "=", value: "Draft" }])).toEqual([]);
		expect((await names([{ field: "docstatus", operator: "=", value: "Submitted" }])).length).toBe(3);
		expect(new Set(await names([{ field: "custom.po_ref", operator: "is set" }]))).toEqual(
			new Set([first, third]),
		);
		expect(await names([{ field: "custom.po_ref", operator: "like", value: "-3" }])).toEqual([third]);
		expect(
			await names([{ field: "custom.po_ref", operator: "!=", value: "PO-1" }], {
				field: "name",
				order: "asc",
			}),
		).toEqual([second, third]);
		expect(await names([{ field: "items.qty", operator: ">=", value: "2" }])).toEqual([first]);

		expect(
			await refused(ctx.token, "Sales Order", {
				columns: ["name"],
				filters: [{ field: "grandTotal", operator: ">", value: "abc" }],
			}),
		).toBe("Grand Total: abc is not a number");
		expect(
			await refused(ctx.token, "Sales Order", {
				columns: ["name"],
				filters: [{ field: "transactionDate", operator: "=", value: "2026-13-45" }],
			}),
		).toBe("Transaction Date: 2026-13-45 is not a date (YYYY-MM-DD)");
		expect(await refused(ctx.token, "Sales Order", { columns: ["nope"] })).toBe(
			"nope is not a field of this report's doctype",
		);
		expect(await refused(ctx.token, "Sales Order", { columns: ["items.qty", "taxes.rate"] })).toBe(
			"Columns and filters can come from one child table only",
		);
	});

	it("3. group by with count and sum", async () => {
		const ctx = await setup();
		await orders(ctx);
		const counted = (
			await run(ctx.token, "Sales Order", { columns: ["name"], groupBy: { field: "customer" } }).expect(200)
		).body as ReportResult;
		expect(counted.columns.map((c) => c.label)).toEqual(["Customer", "Count"]);
		expect(counted.rows).toEqual([
			{ customer: ctx.acme.name, count: 2 },
			{ customer: ctx.beta.name, count: 1 },
		]);
		expect(counted.total).toBe(2);
		const summed = (
			await run(ctx.token, "Sales Order", {
				columns: ["name"],
				groupBy: { field: "customer", aggregate: "Sum", on: "grandTotal" },
			}).expect(200)
		).body as ReportResult;
		expect(summed.columns[1].label).toBe("Sum of Grand Total");
		expect(summed.rows.map((r) => [r.customer, Number(r.sum)])).toEqual([
			[ctx.beta.name, 400],
			[ctx.acme.name, 280],
		]);
	});

	it("4. masters and custom DocTypes", async () => {
		const ctx = await setup();
		await http()
			.post("/masters/Custom Field")
			.set(auth(ctx.token))
			.send({ doctype: "Customer", label: "Tier", fieldtype: "Select", options: "Gold\nSilver" })
			.expect(200);
		await http()
			.put(`/masters/Customer/${ctx.acme.id}`)
			.set(auth(ctx.token))
			.send({ custom: { tier: "Gold" } })
			.expect(200);
		const customers = await rows(ctx.token, "Customer", {
			columns: ["name", "customerGroup", "custom.tier"],
			filters: [{ field: "custom.tier", operator: "=", value: "Gold" }],
		});
		expect(customers).toEqual([{ name: ctx.acme.name, customerGroup: null, "custom.tier": "Gold" }]);

		await http()
			.post("/masters/Custom DocType")
			.set(auth(ctx.token))
			.send({
				docTypeName: "Library Book",
				module: "setup",
				namingSeries: "BOOK",
				fields: [
					{ label: "Title", fieldtype: "Data" },
					{ label: "Pages", fieldtype: "Int" },
				],
			})
			.expect(200);
		for (const [title, pages] of [
			["Dune", 600],
			["Hobbit", 90],
		] as const) {
			const name = (await http().post("/documents/Library Book").set(auth(ctx.token)).expect(200)).body.name;
			await http()
				.put(`/documents/Library Book/${name}`)
				.set(auth(ctx.token))
				.send({ title, pages })
				.expect(200);
		}
		expect(
			await rows(ctx.token, "Library Book", {
				columns: ["title", "pages"],
				filters: [{ field: "pages", operator: ">", value: "100" }],
			}),
		).toEqual([{ title: "Dune", pages: "600" }]);
		const doctypes = (await http().get("/reports/doctypes").set(auth(ctx.token)).expect(200)).body;
		expect(doctypes).toEqual(expect.arrayContaining([{ doctype: "Library Book", kind: "custom" }]));
	});

	it("5. the viewer's permissions filter the rows", async () => {
		const ctx = await setup();
		const [first, second] = await orders(ctx);
		const clerk = await user(ctx, ["Stock User"]);
		const seller = await user(ctx, ["Sales User"]);
		await http()
			.post("/masters/User Permission")
			.set(auth(ctx.token))
			.send({ userId: seller.id, allow: "Customer", forValue: ctx.acme.id })
			.expect(200);
		const report = (
			await save(ctx.token, {
				reportName: `Orders ${uniq()}`,
				reportType: "Report Builder",
				referenceDoctype: "Sales Order",
				settings: { columns: ["name", "customer"] },
			}).expect(200)
		).body as SavedReport;

		await run(clerk.token, "Sales Order", { columns: ["name"] }).expect(403);
		expect(await list(clerk.token)).not.toContain(report.name);
		expect(await list(seller.token)).toContain(report.name);
		const mine = await rows(seller.token, "Sales Order", report.settings);
		expect(new Set(mine.map((r) => r.name))).toEqual(new Set([first, second]));
		expect((await http().get("/reports/doctypes").set(auth(clerk.token)).expect(200)).body).not.toEqual(
			expect.arrayContaining([expect.objectContaining({ doctype: "Sales Order" })]),
		);
	});

	it("6. saved reports: save, open, roles, edit rights and Custom Reports", async () => {
		const ctx = await setup();
		const seller = await user(ctx, ["Sales User"]);
		const manager = await user(ctx, ["Sales Manager"]);
		const clerk = await user(ctx, ["Stock User"]);
		const builder = (name: string, roleIds: string[] = []) => ({
			reportName: name,
			reportType: "Report Builder",
			referenceDoctype: "Sales Order",
			settings: { columns: ["name", "grandTotal"], addTotalsRow: true },
			roleIds,
		});
		const name = `Mine ${uniq()}`;
		const mine = (await save(seller.token, builder(name)).expect(200)).body as SavedReport;
		expect(mine).toMatchObject({ name, reportType: "Report Builder", canEdit: true });
		expect((await http().get(`/reports/${mine.id}`).set(auth(manager.token)).expect(200)).body.canEdit).toBe(
			false,
		);
		await http().put(`/reports/${mine.id}`).set(auth(manager.token)).send(builder(name)).expect(403);
		await http().delete(`/reports/${mine.id}`).set(auth(manager.token)).expect(403);
		const renamed = await http()
			.put(`/reports/${mine.id}`)
			.set(auth(seller.token))
			.send(builder(`${name} 2`))
			.expect(200);
		expect(renamed.body.name).toBe(`${name} 2`);
		expect((await http().get(`/reports/${mine.id}`).set(auth(ctx.token)).expect(200)).body.canEdit).toBe(
			true,
		);

		const limited = (
			await save(ctx.token, builder(`Managers ${uniq()}`, [ctx.admin.roleId("Sales Manager")])).expect(200)
		).body as SavedReport;
		expect(await list(manager.token)).toContain(limited.name);
		expect(await list(seller.token)).not.toContain(limited.name);
		await http().get(`/reports/${limited.id}`).set(auth(seller.token)).expect(404);

		const ledger = (
			await save(ctx.token, {
				reportName: `Cash ledger ${uniq()}`,
				reportType: "Custom Report",
				referenceReport: "general-ledger",
				settings: {
					filters: { accountId: ctx.account("Cash"), fromDate: "2026-01-01" },
					hiddenColumns: ["voucherType"],
				},
			}).expect(200)
		).body as SavedReport;
		const opened = (await http().get(`/reports/${ledger.id}`).set(auth(ctx.token)).expect(200)).body;
		expect(opened).toMatchObject({
			reportType: "Custom Report",
			referenceReport: "general-ledger",
			settings: { filters: { accountId: ctx.account("Cash") }, hiddenColumns: ["voucherType"] },
		});
		// General Ledger needs accounts read, which a Stock User lacks.
		expect(await list(clerk.token)).not.toContain(ledger.name);
		expect(await list(seller.token)).toContain(ledger.name);

		await http().delete(`/reports/${mine.id}`).set(auth(seller.token)).expect(200);
		await http().get(`/reports/${mine.id}`).set(auth(seller.token)).expect(404);
	});

	it("7. rules", async () => {
		const ctx = await setup();
		const base = {
			reportName: `Dup ${uniq()}`,
			reportType: "Report Builder",
			referenceDoctype: "Sales Order",
			settings: { columns: ["name"] },
		};
		await save(ctx.token, base).expect(200);
		expect((await save(ctx.token, base).expect(400)).body.message).toBe(
			`Report ${base.reportName} already exists`,
		);
		expect(
			(await save(ctx.token, { ...base, reportName: "x", referenceDoctype: "Nowhere" }).expect(400)).body
				.message,
		).toBe("Nowhere is not a doctype you can report on");
		expect(
			(
				await save(ctx.token, {
					reportName: "y",
					reportType: "Custom Report",
					referenceReport: "nope",
					settings: {},
				}).expect(400)
			).body.message,
		).toBe("nope is not a built-in report");
		expect(
			(
				await save(ctx.token, {
					...base,
					reportName: "z",
					settings: { columns: ["name"], groupBy: { field: "customer", aggregate: "Sum", on: "name" } },
				}).expect(400)
			).body.message,
		).toBe("Sum needs a number field");
		await save(ctx.token, { ...base, reportName: "w", settings: { columns: [] } }).expect(422);
		await save(ctx.token, { ...base, reportName: "v", roleIds: [ctx.acme.id] }).expect(400);
	});

	it("8. company isolation", async () => {
		const ctx = await setup();
		const other = await setup();
		await orders(ctx);
		const report = (
			await save(ctx.token, {
				reportName: `Ours ${uniq()}`,
				reportType: "Report Builder",
				referenceDoctype: "Sales Order",
				settings: { columns: ["name"] },
			}).expect(200)
		).body as SavedReport;
		expect(await list(other.token)).not.toContain(report.name);
		await http().get(`/reports/${report.id}`).set(auth(other.token)).expect(404);
		await http().delete(`/reports/${report.id}`).set(auth(other.token)).expect(404);
		expect(
			((await run(other.token, "Sales Order", { columns: ["name"] }).expect(200)).body as ReportResult).total,
		).toBe(0);
		// The same name is free in another company.
		await save(other.token, {
			reportName: report.name,
			reportType: "Report Builder",
			referenceDoctype: "Sales Order",
			settings: { columns: ["name"] },
		}).expect(200);
	});
});
