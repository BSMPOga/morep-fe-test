import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { DOCUMENT_TABLES } from "../src/modules/documents/document-tables.registry";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Custom fields, Customize Form and custom DocTypes. Scenario numbers match docs/modules/customization.md.
const today = () => new Date().toISOString().slice(0, 10);

describe("customization (e2e)", () => {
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
		const [warehouse, state, action] = await Promise.all([
			api.ids(admin.token, "Warehouse"),
			api.ids(admin.token, "Workflow State"),
			api.ids(admin.token, "Workflow Action"),
		]);
		const item = await api.stockItem(admin.token);
		return { admin, token: admin.token, warehouse, state, action, item };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const master = (token: string, doctype: string) => ({
		create: (body: object) => http().post(`/masters/${doctype}`).set(auth(token)).send(body),
		update: (id: string, body: object) => http().put(`/masters/${doctype}/${id}`).set(auth(token)).send(body),
		get: (id: string) => http().get(`/masters/${doctype}/${id}`).set(auth(token)),
		remove: (id: string) => http().delete(`/masters/${doctype}/${id}`).set(auth(token)),
	});

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		createRaw: () => http().post(`/documents/${doctype}`).set(auth(token)),
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		amend: (name: string) => http().post(`/documents/${doctype}/${name}/amend`).set(auth(token)),
		from: (source: string, name: string) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send({}),
		step: (name: string, action: string) =>
			http().post(`/documents/${doctype}/${name}/workflow`).set(auth(token)).send({ action }),
		page: async () =>
			(await http().get(`/documents/${doctype}/page?limit=100`).set(auth(token)).expect(200)).body as {
				rows: { name: string }[];
				total: number;
			},
	});

	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return name;
	}

	const field = (ctx: Ctx, body: object) => master(ctx.token, "Custom Field").create(body);

	function customer(ctx: Ctx, extra: object = {}) {
		return master(ctx.token, "Customer").create({ customerName: `Customer ${uniq()}`, ...extra });
	}

	const salesOrder = (customerId: string, ctx: Ctx, custom: object) => ({
		customerId,
		transactionDate: today(),
		deliveryDate: today(),
		items: [{ itemId: ctx.item.id, qty: "1", rate: "50", warehouseId: ctx.warehouse("Stores") }],
		custom,
	});

	// Library Book: the custom DocType of scenarios 4 and 7.
	async function libraryBook(ctx: Ctx) {
		const name = `Library Book ${uniq().slice(0, 6)}`.replace(/[^A-Za-z0-9 ]/g, "");
		await master(ctx.token, "Custom DocType")
			.create({
				docTypeName: name,
				module: "setup",
				namingSeries: "BOOK",
				fields: [
					{ label: "Title", fieldtype: "Data", reqd: true, inListView: true },
					{ label: "Pages", fieldtype: "Int" },
					{ label: "Genre", fieldtype: "Select", options: "Fiction\nScience" },
					{ label: "Shelf", fieldtype: "Link", options: "Warehouse" },
				],
			})
			.expect(200);
		return name;
	}

	it("every document header has a custom column", () => {
		const missing = Object.entries(DOCUMENT_TABLES).filter(
			([, tables]) => !db.getMetadata(tables.header).findColumnWithPropertyName("custom"),
		);
		expect(missing.map(([doctype]) => doctype)).toEqual([]);
	});

	it("1. custom fields on a master: mandatory, select, defaults, unknown keys", async () => {
		const ctx = await setup();
		await field(ctx, { doctype: "Customer", label: "Loyalty Number", fieldtype: "Data", reqd: true }).expect(
			200,
		);
		await field(ctx, {
			doctype: "Customer",
			label: "Tier",
			fieldtype: "Select",
			options: "Gold\nSilver",
			default: "Silver",
		}).expect(200);

		expect((await customer(ctx).expect(400)).body.message).toBe("Value missing for Customer: Loyalty Number");
		expect(
			(await customer(ctx, { custom: { loyalty_number: "L1", tier: "Bronze" } }).expect(400)).body.message,
		).toBe("Tier: must be one of Gold, Silver");
		const made = await customer(ctx, { custom: { loyalty_number: "L1", stray: "x" } }).expect(200);
		expect(made.body.custom).toEqual({ loyalty_number: "L1", tier: "Silver" });

		// An update is a patch: custom values left out keep theirs.
		const updated = await master(ctx.token, "Customer")
			.update(made.body.id, { custom: { tier: "Gold" } })
			.expect(200);
		expect(updated.body.custom).toEqual({ loyalty_number: "L1", tier: "Gold" });
		expect((await master(ctx.token, "Customer").get(made.body.id).expect(200)).body.custom.tier).toBe("Gold");

		const meta = (await http().get("/customization/meta/Customer").set(auth(ctx.token)).expect(200)).body;
		expect(meta.fields.map((row: { fieldname: string }) => row.fieldname)).toEqual([
			"loyalty_number",
			"tier",
		]);
	});

	it("2. custom fields on a document: save, amend, make-from, links, mandatory on submit", async () => {
		const ctx = await setup();
		const other = await setup();
		await field(ctx, {
			doctype: "Sales Order",
			label: "Pickup Warehouse",
			fieldtype: "Link",
			options: "Warehouse",
		}).expect(200);
		await field(ctx, { doctype: "Sales Order", label: "Gift Wrap", fieldtype: "Check" }).expect(200);
		await field(ctx, { doctype: "Sales Invoice", label: "Gift Wrap", fieldtype: "Check" }).expect(200);
		const customerId = (await customer(ctx).expect(200)).body.id as string;
		const orders = doc(ctx.token, "Sales Order");

		const name = await orders.create();
		await orders
			.save(name, salesOrder(customerId, ctx, { pickup_warehouse: other.warehouse("Stores") }))
			.expect(400);
		const custom = { pickup_warehouse: ctx.warehouse("Stores"), gift_wrap: true };
		await orders.save(name, salesOrder(customerId, ctx, custom)).expect(200);
		expect((await orders.get(name).expect(200)).body.payload.custom).toEqual(custom);

		const invoice = await doc(ctx.token, "Sales Invoice").from(
			"Sales Order",
			(await orders.submit(name).expect(200)).body.name,
		);
		expect(invoice.status).toBe(200);
		expect(invoice.body.payload.custom).toEqual({ gift_wrap: true });

		await orders.cancel(name).expect(200);
		const amended = (await orders.amend(name).expect(200)).body;
		expect(amended.payload.custom).toEqual(custom);

		await field(ctx, { doctype: "Sales Order", label: "Courier", fieldtype: "Data", reqd: true }).expect(200);
		// The amendment starts without the new mandatory field, but cannot be submitted without it.
		expect((await orders.submit(amended.name).expect(400)).body.message).toBe(
			"Value missing for Sales Order: Courier",
		);
		await orders.save(amended.name, salesOrder(customerId, ctx, { ...custom })).expect(400);
		await orders.save(amended.name, salesOrder(customerId, ctx, { ...custom, courier: "DHL" })).expect(200);
		await orders.submit(amended.name).expect(200);
	});

	it("3. Customize Form makes a standard master field mandatory", async () => {
		const ctx = await setup();
		const form = (fields: object[]) =>
			http().put("/customization/forms/Customer").set(auth(ctx.token)).send({ fields });

		const meta = (await form([{ fieldname: "customerGroupId", reqd: true, label: "Segment" }]).expect(200))
			.body;
		expect(meta.properties).toEqual([
			{ fieldname: "customerGroupId", property: "label", value: "Segment" },
			{ fieldname: "customerGroupId", property: "reqd", value: "1" },
		]);
		expect((await customer(ctx).expect(400)).body.message).toBe("Value missing for Customer: Segment");
		const groups = await api.ids(ctx.token, "Customer Group");
		await customer(ctx, { customerGroupId: groups("Commercial") }).expect(200);

		await form([]).expect(200);
		await customer(ctx).expect(200);
		await http()
			.put("/customization/forms/Sales Order")
			.set(auth(ctx.token))
			.send({ fields: [] })
			.expect(400);
	});

	it("4. a custom DocType's records are documents", async () => {
		const ctx = await setup();
		const books = await libraryBook(ctx);
		const docs = doc(ctx.token, books);

		const name = await docs.create();
		expect(name).toMatch(/^BOOK-\d{4}-\d+$/);
		expect((await docs.save(name, { pages: "300" }).expect(400)).body.message).toBe(
			`Value missing for ${books}: Title`,
		);
		expect((await docs.save(name, { title: "Dune", pages: "many" }).expect(400)).body.message).toBe(
			"Pages: must be a whole number",
		);
		expect((await docs.save(name, { title: "Dune", genre: "Poetry" }).expect(400)).body.message).toBe(
			"Genre: must be one of Fiction, Science",
		);
		const body = { title: "Dune", pages: "412", genre: "Fiction", shelf: ctx.warehouse("Stores"), x: 1 };
		const saved = (await docs.save(name, body).expect(200)).body;
		expect(saved.payload).toEqual({
			title: "Dune",
			pages: 412,
			genre: "Fiction",
			shelf: ctx.warehouse("Stores"),
		});
		expect((await docs.page()).rows.map((row) => row.name)).toEqual([name]);
		expect((await docs.submit(name).expect(400)).body.message).toBe(`${books} is not submittable`);

		const reader = await api.invite(ctx.token, [ctx.admin.roleId("Stock User")]);
		expect((await doc(reader.token, books).get(name).expect(200)).body.payload.title).toBe("Dune");
		await doc(reader.token, books).createRaw().expect(403);
		const meta = (await http().get(`/customization/meta/${books}`).set(auth(reader.token)).expect(200)).body;
		expect(meta.doctype).toMatchObject({ name: books, isSubmittable: false, namingSeries: "BOOK" });
	});

	it("5. a submittable custom DocType with a child table under a workflow", async () => {
		const ctx = await setup();
		const tag = uniq()
			.replace(/[^A-Za-z0-9]/g, "")
			.slice(0, 6);
		const items = `Loan Item ${tag}`;
		const loans = `Loan Request ${tag}`;
		await master(ctx.token, "Custom DocType")
			.create({
				docTypeName: items,
				module: "accounts",
				isChildTable: true,
				fields: [
					{ label: "Purpose", fieldtype: "Data", reqd: true },
					{ label: "Amount", fieldtype: "Currency" },
				],
			})
			.expect(200);
		await master(ctx.token, "Custom DocType")
			.create({
				docTypeName: loans,
				module: "accounts",
				isSubmittable: true,
				namingSeries: "LOAN",
				fields: [
					{ label: "Applicant", fieldtype: "Data", reqd: true },
					{ label: "Items", fieldtype: "Table", options: items },
				],
			})
			.expect(200);
		const docs = doc(ctx.token, loans);
		await docs.createRaw().expect(200);
		await doc(ctx.token, items).createRaw().expect(400);

		const name = await docs.create();
		expect(
			(await docs.save(name, { applicant: "Ada", items: [{ amount: "10" }] }).expect(400)).body.message,
		).toBe(`Value missing for ${items}: Purpose in row 1`);
		const saved = await docs
			.save(name, { applicant: "Ada", items: [{ purpose: "Laptop", amount: "1200.50", extra: 1 }] })
			.expect(200);
		expect(saved.body.payload.items).toEqual([{ purpose: "Laptop", amount: "1200.50" }]);
		expect((await docs.submit(name).expect(200)).body.docstatus).toBe(1);
		expect((await docs.cancel(name).expect(200)).body.docstatus).toBe(2);

		const manager = ctx.admin.roleId("Accounts Manager");
		await master(ctx.token, "Workflow")
			.create({
				workflowName: `Loans ${uniq()}`,
				documentType: loans,
				isActive: true,
				states: [
					{ stateId: ctx.state("Draft"), docStatus: 0, allowEditRoleId: manager },
					{ stateId: ctx.state("Approved"), docStatus: 1, allowEditRoleId: manager },
				],
				transitions: [
					{
						stateId: ctx.state("Draft"),
						actionId: ctx.action("Approve"),
						nextStateId: ctx.state("Approved"),
						allowedRoleId: manager,
					},
				],
			})
			.expect(200);
		const next = await draft(ctx.token, loans, { applicant: "Grace" });
		const clerk = await api.invite(ctx.token, [ctx.admin.roleId("Accounts User")]);
		expect((await doc(clerk.token, loans).submit(next).expect(400)).body.message).toBe(
			"You cannot submit this document from workflow state Draft",
		);
		const approved = (await docs.step(next, "Approve").expect(200)).body;
		expect(approved).toMatchObject({ docstatus: 1, workflowState: { name: "Approved" } });
	});

	it("6. rules for custom fields and custom DocTypes", async () => {
		const ctx = await setup();
		const refuse = async (doctype: string, body: object, message: string) =>
			expect((await master(ctx.token, doctype).create(body).expect(400)).body.message).toBe(message);
		const docType = (extra: object) => ({
			docTypeName: `Thing ${uniq()
				.replace(/[^A-Za-z0-9]/g, "")
				.slice(0, 6)}`,
			module: "setup",
			namingSeries: "THING",
			fields: [{ label: "Title", fieldtype: "Data" }],
			...extra,
		});

		await refuse(
			"Custom Field",
			{ doctype: "Customer", label: "Code", fieldname: "Bad Name", fieldtype: "Data" },
			"Fieldname Bad Name is not valid: use lower case letters, digits and underscores, starting with a letter",
		);
		await field(ctx, { doctype: "Customer", label: "Code", fieldtype: "Data" }).expect(200);
		await refuse(
			"Custom Field",
			{ doctype: "Customer", label: "Code", fieldtype: "Data" },
			"Custom Field code already exists in Customer",
		);
		await refuse(
			"Custom Field",
			{ doctype: "User Permission", label: "X", fieldtype: "Data" },
			"User Permission cannot be customized",
		);
		await refuse(
			"Custom Field",
			{ doctype: "Customer", label: "Kind", fieldtype: "Select" },
			"Kind: a Select field needs options, one per line",
		);
		await refuse(
			"Custom Field",
			{ doctype: "Customer", label: "Rows", fieldtype: "Table", options: "Customer" },
			"Rows: a Table field can only be added to a custom DocType that is not a child table",
		);
		await refuse("Custom DocType", docType({ docTypeName: "Customer" }), "Customer is a standard DocType");
		await refuse(
			"Custom DocType",
			docType({ isChildTable: true, isSubmittable: true }),
			"A child table cannot be submittable",
		);
		await refuse(
			"Custom DocType",
			docType({ fields: [{ label: "Lines", fieldtype: "Table", options: "Customer" }] }),
			"Lines: Customer is not a custom child table",
		);
		await refuse(
			"Custom DocType",
			docType({
				fields: [
					{ label: "A", fieldtype: "Data" },
					{ label: "a", fieldtype: "Data" },
				],
			}),
			"Fieldname a appears more than once",
		);
		await refuse(
			"Custom DocType",
			docType({ namingSeries: null }),
			"Naming Series: use capital letters, digits and dashes, such as BOOK",
		);

		const made = (await master(ctx.token, "Custom DocType").create(docType({})).expect(200)).body;
		await refuse(
			"Custom DocType",
			docType({ docTypeName: made.name.toLowerCase() }),
			`${made.name.toLowerCase()} clashes with Custom DocType ${made.name}`,
		);
		expect(
			(
				await master(ctx.token, "Custom DocType")
					.update(made.id, { docTypeName: `${made.name}X` })
					.expect(400)
			).body.message,
		).toBe("A Custom DocType cannot be renamed");
		await doc(ctx.token, made.name).create();
		expect((await master(ctx.token, "Custom DocType").remove(made.id).expect(400)).body.message).toBe(
			`Cannot delete Custom DocType ${made.name}: it has records`,
		);

		const clerk = await api.invite(ctx.token, [ctx.admin.roleId("Stock User")]);
		await master(clerk.token, "Custom Field")
			.create({ doctype: "Customer", label: "Y", fieldtype: "Data" })
			.expect(403);
		await http().put("/customization/forms/Customer").set(auth(clerk.token)).send({ fields: [] }).expect(403);
	});

	it("7. user permissions check custom Link fields", async () => {
		const ctx = await setup();
		const books = await libraryBook(ctx);
		await field(ctx, {
			doctype: "Sales Order",
			label: "Pickup Warehouse",
			fieldtype: "Link",
			options: "Warehouse",
		}).expect(200);
		const customerId = (await customer(ctx).expect(200)).body.id as string;
		const inStores = await draft(ctx.token, books, { title: "A", shelf: ctx.warehouse("Stores") });
		const inGoods = await draft(ctx.token, books, { title: "B", shelf: ctx.warehouse("Finished Goods") });
		const order = await draft(
			ctx.token,
			"Sales Order",
			salesOrder(customerId, ctx, { pickup_warehouse: ctx.warehouse("Finished Goods") }),
		);

		const invited = await api.invite(ctx.token, [
			ctx.admin.roleId("Stock User"),
			ctx.admin.roleId("Sales User"),
		]);
		const [row] = await db.query(`SELECT id FROM users WHERE email = $1`, [invited.email]);
		await master(ctx.token, "User Permission")
			.create({ userId: row.id, allow: "Warehouse", forValue: ctx.warehouse("Stores") })
			.expect(200);

		const asUser = doc(invited.token, books);
		expect((await asUser.page()).rows.map((r) => r.name)).toEqual([inStores]);
		expect((await asUser.get(inGoods).expect(403)).body.message).toBe(
			`You are not allowed to access this ${books} record because it is linked to Warehouse 'Finished Goods' in field Shelf`,
		);
		await asUser.get(inStores).expect(200);
		expect((await doc(invited.token, "Sales Order").page()).rows.map((r) => r.name)).not.toContain(order);
		await doc(invited.token, "Sales Order").get(order).expect(403);
	});

	it("8. customizations stay in their company", async () => {
		const a = await setup();
		const b = await setup();
		const books = await libraryBook(a);
		await field(a, { doctype: "Customer", label: "Loyalty Number", fieldtype: "Data", reqd: true }).expect(
			200,
		);
		await http()
			.put("/customization/forms/Customer")
			.set(auth(a.token))
			.send({ fields: [{ fieldname: "customerGroupId", reqd: true }] })
			.expect(200);

		const meta = (await http().get("/customization/meta/Customer").set(auth(b.token)).expect(200)).body;
		expect(meta).toMatchObject({ fields: [], properties: [] });
		await customer(b).expect(200);
		expect((await doc(b.token, books).createRaw().expect(400)).body.message).toBe(`Unknown doctype ${books}`);
		expect((await http().get("/customization/doctypes").set(auth(b.token)).expect(200)).body).toEqual([]);
	});
});
