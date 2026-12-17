import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import type { DataImportResult } from "../src/shared";
import { Api, auth, uniq } from "./support/api";

// Data Import. Scenario numbers match docs/modules/data-import.md.
const today = () => new Date().toISOString().slice(0, 10);
const csv = (...lines: string[][]) => lines.map((line) => line.join(",")).join("\r\n");

describe("data import (e2e)", () => {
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
		const item = await api.stockItem(admin.token);
		return { admin, token: admin.token, item };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const importFile = (token: string, doctype: string, text: string, fields: Record<string, string> = {}) => {
		const request = http()
			.post(`/data-import/${doctype}`)
			.set(auth(token))
			.attach("file", Buffer.from(text), "data.csv");
		for (const [key, value] of Object.entries(fields)) request.field(key, value);
		return request;
	};
	const run = async (token: string, doctype: string, text: string, fields: Record<string, string> = {}) =>
		(await importFile(token, doctype, text, fields).expect(200)).body as DataImportResult;

	const customer = async (ctx: Ctx, name: string) =>
		(await http().get("/masters/Customer").set(auth(ctx.token)).expect(200)).body.find(
			(row: { name: string }) => row.name === name,
		);

	it("1. masters: names resolve links, a bad row fails on its own", async () => {
		const ctx = await setup();
		const [a, b, c] = [`A ${uniq()}`, `B ${uniq()}`, `C ${uniq()}`];
		const result = await run(
			ctx.token,
			"Customer",
			csv(
				["customerName", "customerGroup", "creditLimit"],
				[a, "Commercial", "500"],
				[b, "Nowhere", ""],
				[c, "Government", ""],
			),
		);
		expect(result).toMatchObject({ status: "Partial Success", total: 3, imported: 2 });
		expect(result.log[1]).toEqual({ rows: [3], success: false, message: "Customer Group Nowhere not found" });
		expect(result.log[0]).toMatchObject({ rows: [2], success: true, name: a });
		expect(await customer(ctx, a)).toMatchObject({ customerGroup: "Commercial", creditLimit: "500" });
		expect(await customer(ctx, b)).toBeUndefined();

		const listed = (await http().get("/data-import").set(auth(ctx.token)).expect(200)).body;
		expect(listed[0]).toMatchObject({ id: result.id, doctype: "Customer", status: "Partial Success" });
		const found = (await http().get(`/data-import/${result.id}`).set(auth(ctx.token)).expect(200)).body;
		expect(found.log).toHaveLength(3);
	});

	it("2. documents with child rows on the lines below", async () => {
		const ctx = await setup();
		const second = await api.stockItem(ctx.token);
		const [x, y] = [`X ${uniq()}`, `Y ${uniq()}`];
		await run(ctx.token, "Customer", csv(["customerName"], [x], [y]));
		const header = [
			"customerName",
			"transactionDate",
			"deliveryDate",
			"items.item",
			"items.qty",
			"items.rate",
			"items.warehouse",
		];
		const result = await run(
			ctx.token,
			"Sales Order",
			csv(
				["customer", ...header.slice(1)],
				[x, today(), today(), ctx.item.code, "2", "10", "Stores"],
				["", "", "", second.code, "3", "20", "Stores"],
				[y, today(), today(), ctx.item.code, "1", "5", "Stores"],
			),
		);
		expect(result.log.map((log) => log.message ?? "ok")).toEqual(["ok", "ok"]);
		expect(result.log[0].rows).toEqual([2, 3]);
		const order = (
			await http().get(`/documents/Sales Order/${result.log[0].name}`).set(auth(ctx.token)).expect(200)
		).body;
		expect(order.docstatus).toBe(0);
		expect(order.payload.items.map((row: { itemId: string; qty: string }) => [row.itemId, row.qty])).toEqual([
			[ctx.item.id, "2"],
			[second.id, "3"],
		]);
	});

	it("3. submit after import; a row that fails to save leaves no draft", async () => {
		const ctx = await setup();
		const before = await db.query(`SELECT count(*)::int AS n FROM documents WHERE "companyId" = $1`, [
			ctx.admin.companyId,
		]);
		const result = await run(
			ctx.token,
			"Stock Entry",
			csv(
				[
					"purpose",
					"postingDate",
					"items.item",
					"items.sWarehouse",
					"items.tWarehouse",
					"items.qty",
					"items.basicRate",
				],
				["Material Receipt", today(), ctx.item.code, "", "Stores", "5", "10"],
				["Material Receipt", "not-a-date", ctx.item.code, "", "Stores", "5", "10"],
				["Material Issue", today(), ctx.item.code, "Stores", "", "500", "10"],
			),
			{ submitAfterImport: "true" },
		);
		expect(result).toMatchObject({ status: "Partial Success", imported: 1 });
		const submitted = (
			await http().get(`/documents/Stock Entry/${result.log[0].name}`).set(auth(ctx.token)).expect(200)
		).body;
		expect(submitted.docstatus).toBe(1);
		expect(result.log[1]).toMatchObject({ success: false, rows: [3] });
		expect(result.log[1].message).toMatch(/^postingDate: /);
		// The issue saves, then cannot be submitted for want of stock: it stays a draft.
		expect(result.log[2]).toMatchObject({ success: false });
		expect(result.log[2].message).toMatch(/^Saved as draft .+; not submitted: /);
		const after = await db.query(`SELECT count(*)::int AS n FROM documents WHERE "companyId" = $1`, [
			ctx.admin.companyId,
		]);
		expect(after[0].n - before[0].n).toBe(2);
	});

	it("4. update existing masters by name", async () => {
		const ctx = await setup();
		const name = `U ${uniq()}`;
		await run(ctx.token, "Customer", csv(["customerName", "customerGroup"], [name, "Commercial"]));
		const result = await run(
			ctx.token,
			"Customer",
			csv(["name", "creditLimit"], [name, "750"], ["Nobody", "1"]),
			{ importType: "Update Existing Records" },
		);
		expect(result).toMatchObject({ status: "Partial Success", imported: 1 });
		expect(result.log[1].message).toBe("Customer Nobody not found");
		expect(await customer(ctx, name)).toMatchObject({ creditLimit: "750", customerGroup: "Commercial" });
		expect(
			(
				await importFile(ctx.token, "Customer", csv(["creditLimit"], ["1"]), {
					importType: "Update Existing Records",
				}).expect(400)
			).body.message,
		).toBe("Add a name column to update existing records");
	});

	it("5. permissions and user permissions apply to every row", async () => {
		const ctx = await setup();
		const clerk = await api.invite(ctx.token, [ctx.admin.roleId("Stock User")]);
		const refused = await run(clerk.token, "Customer", csv(["customerName"], [`Z ${uniq()}`]));
		expect(refused).toMatchObject({ status: "Error", imported: 0 });
		expect(refused.log[0].success).toBe(false);

		const [row] = await db.query(`SELECT id FROM users WHERE email = $1`, [clerk.email]);
		const stores = (await api.ids(ctx.token, "Warehouse"))("Stores");
		await http()
			.post("/masters/User Permission")
			.set(auth(ctx.token))
			.send({ userId: row.id, allow: "Warehouse", forValue: stores })
			.expect(200);
		const entries = await run(
			clerk.token,
			"Stock Entry",
			csv(
				["purpose", "postingDate", "items.item", "items.tWarehouse", "items.qty", "items.basicRate"],
				["Material Receipt", today(), ctx.item.code, "Finished Goods", "1", "10"],
				["Material Receipt", today(), ctx.item.code, "Stores", "1", "10"],
			),
		);
		expect(entries.log.map((log) => log.success)).toEqual([false, true]);
		expect(entries.log[0].message).toContain("linked to Warehouse 'Finished Goods'");
	});

	it("6. custom fields and custom DocTypes", async () => {
		const ctx = await setup();
		await http()
			.post("/masters/Custom Field")
			.set(auth(ctx.token))
			.send({ doctype: "Customer", label: "Loyalty Number", fieldtype: "Data", reqd: true })
			.expect(200);
		const [a, b] = [`L ${uniq()}`, `M ${uniq()}`];
		const result = await run(
			ctx.token,
			"Customer",
			csv(["customerName", "custom.loyalty_number"], [a, "L-1"], [b, ""]),
		);
		expect(result.log.map((log) => log.success)).toEqual([true, false]);
		expect(result.log[1].message).toBe("Value missing for Customer: Loyalty Number");
		expect((await customer(ctx, a)).custom).toEqual({ loyalty_number: "L-1" });

		const books = `Book ${uniq().replace(/[^A-Za-z0-9]/g, "")}`;
		await http()
			.post("/masters/Custom DocType")
			.set(auth(ctx.token))
			.send({
				docTypeName: books,
				module: "setup",
				namingSeries: "BK",
				fields: [
					{ label: "Title", fieldtype: "Data", reqd: true },
					{ label: "Pages", fieldtype: "Int" },
					{ label: "Shelf", fieldtype: "Link", options: "Warehouse" },
				],
			})
			.expect(200);
		const imported = await run(ctx.token, books, csv(["title", "pages", "shelf"], ["Dune", "412", "Stores"]));
		expect(imported.status).toBe("Success");
		const book = (
			await http().get(`/documents/${books}/${imported.log[0].name}`).set(auth(ctx.token)).expect(200)
		).body;
		expect(book.payload).toMatchObject({ title: "Dune", pages: 412 });
		expect(book.payload.shelf).toBe((await api.ids(ctx.token, "Warehouse"))("Stores"));
	});

	it("7. template, preview and limits", async () => {
		const ctx = await setup();
		const template = await http().get("/data-import/Sales Order/template").set(auth(ctx.token)).expect(200);
		expect(template.headers["content-type"]).toContain("text/csv");
		const header = template.text.trim().split(",");
		expect(header).toEqual(
			expect.arrayContaining(["customer", "transactionDate", "items.item", "items.qty"]),
		);
		expect(header).not.toContain("customerId");

		const preview = (
			await http()
				.post("/data-import/Customer/preview")
				.set(auth(ctx.token))
				.attach("file", Buffer.from(csv(["customerName", "shoeSize"], ["P", "9"])), "p.csv")
				.expect(200)
		).body;
		expect(preview.columns).toEqual([
			{ header: "customerName", field: "customerName" },
			{ header: "shoeSize", warning: "Column shoeSize is not a field; it is skipped" },
		]);
		expect(preview).toMatchObject({ records: 1, sample: [{ customerName: "P" }] });

		const refuse = async (doctype: string, text: string, message: string, fields = {}) =>
			expect((await importFile(ctx.token, doctype, text, fields).expect(400)).body.message).toBe(message);
		await refuse("Customer", "customerName\r\n", "The file has no rows to import");
		await refuse(
			"Customer",
			["customerName", ...Array.from({ length: 5001 }, (_, i) => `C${i}`)].join("\n"),
			"A file can have at most 5000 rows",
		);
		await refuse("Sales Order", csv(["name"], ["X"]), "Update Existing Records works on masters only", {
			importType: "Update Existing Records",
		});
		await refuse("Nonsense", csv(["a"], ["b"]), "Unknown doctype Nonsense");
		const doctypes = (await http().get("/data-import/doctypes").set(auth(ctx.token)).expect(200)).body;
		expect(doctypes).toEqual(
			expect.arrayContaining([{ doctype: "Customer", kind: "master", submittable: false }]),
		);
	});

	it("8. imports and names stay in their company", async () => {
		const a = await setup();
		const b = await setup();
		const name = `Only A ${uniq()}`;
		const mine = await run(a.token, "Customer", csv(["customerName"], [name]));
		await run(b.token, "Customer", csv(["customerName"], [`Only B ${uniq()}`]));
		const result = await run(
			b.token,
			"Sales Order",
			csv(
				["customer", "transactionDate", "deliveryDate", "items.item", "items.qty", "items.rate"],
				[name, today(), today(), b.item.code, "1", "1"],
			),
		);
		expect(result.log[0].message).toBe(`Customer ${name} not found`);
		const listed = (await http().get("/data-import").set(auth(b.token)).expect(200)).body;
		expect(listed.map((row: { id: string }) => row.id)).not.toContain(mine.id);
		await http().get(`/data-import/${mine.id}`).set(auth(b.token)).expect(404);
	});
});
