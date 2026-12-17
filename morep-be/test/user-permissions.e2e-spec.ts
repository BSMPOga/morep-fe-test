import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { DOCUMENT_TABLES } from "../src/modules/documents/document-tables.registry";
import { MailService } from "../src/modules/mail/mail.service";
import { documentPayloadSchemas } from "../src/shared";
import { Api, auth, uniq } from "./support/api";

// User permissions: record-level access. Scenario numbers match docs/modules/user-permissions.md.
const today = () => new Date().toISOString().slice(0, 10);

describe("user permissions (e2e)", () => {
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
		const [warehouse, itemGroup] = await Promise.all([
			api.ids(admin.token, "Warehouse"),
			api.ids(admin.token, "Item Group"),
		]);
		const item = await api.stockItem(admin.token);
		return { admin, token: admin.token, warehouse, itemGroup, item };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	// A user of the company with the given roles, and their id.
	async function user(ctx: Ctx, roles: string[]) {
		const invited = await api.invite(
			ctx.token,
			roles.map((role) => ctx.admin.roleId(role)),
		);
		const [row] = await db.query(`SELECT id FROM users WHERE email = $1`, [invited.email]);
		return { ...invited, id: row.id as string };
	}

	const grant = (ctx: Ctx, body: object) =>
		http().post("/masters/User Permission").set(auth(ctx.token)).send(body);

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		page: async () =>
			(await http().get(`/documents/${doctype}/page?limit=100`).set(auth(token)).expect(200)).body as {
				rows: { name: string }[];
				total: number;
			},
		step: (name: string, action: string) =>
			http().post(`/documents/${doctype}/${name}/workflow`).set(auth(token)).send({ action }),
	});

	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return name;
	}

	const receipt = (ctx: Ctx, warehouse: string, rowWarehouse = warehouse) => ({
		purpose: "Material Receipt",
		postingDate: today(),
		toWarehouseId: ctx.warehouse(warehouse),
		items: [{ itemId: ctx.item.id, tWarehouseId: ctx.warehouse(rowWarehouse), qty: "1", basicRate: "10" }],
	});

	const options = async (token: string, doctype: string, q = "") =>
		(
			(await http().get(`/masters/${doctype}/options`).query({ q }).set(auth(token)).expect(200)).body as {
				name: string;
			}[]
		).map((row) => row.name);

	it("every document doctype has typed tables for user permissions to read", () => {
		expect(Object.keys(documentPayloadSchemas).filter((doctype) => !DOCUMENT_TABLES[doctype])).toEqual([]);
	});

	it("1. a user allowed one warehouse sees and uses only that warehouse", async () => {
		const ctx = await setup();
		const clerk = await user(ctx, ["Stock User"]);
		const other = await user(ctx, ["Stock User"]);
		const elsewhere = await draft(ctx.token, "Stock Entry", receipt(ctx, "Finished Goods"));
		await grant(ctx, { userId: clerk.id, allow: "Warehouse", forValue: ctx.warehouse("Stores") }).expect(200);
		const entries = doc(clerk.token, "Stock Entry");

		expect(await options(clerk.token, "Warehouse")).toEqual(["Stores"]);
		const list = (await http().get("/masters/Warehouse").set(auth(clerk.token)).expect(200)).body;
		expect(list.map((row: { name: string }) => row.name)).toEqual(["Stores"]);
		// The tree starts from the top-most warehouses the user may see.
		const roots = await http().get("/masters/Warehouse/page?parent=root").set(auth(clerk.token)).expect(200);
		expect(roots.body.rows.map((row: { name: string }) => row.name)).toEqual(["Stores"]);
		const page = await entries.page();
		expect(page.rows.map((row) => row.name)).not.toContain(elsewhere);
		expect(page.total).toBe(page.rows.length);
		const refused = await entries.get(elsewhere).expect(403);
		expect(refused.body.message).toBe(
			"You are not allowed to access this Stock Entry record because it is linked to Warehouse 'Finished Goods' " +
				"in field To Warehouse",
		);
		await http()
			.get(`/masters/Warehouse/${ctx.warehouse("Finished Goods")}`)
			.set(auth(clerk.token))
			.expect(403);

		const mine = await entries.create();
		await entries.save(mine, receipt(ctx, "Finished Goods")).expect(403);
		await entries.save(mine, receipt(ctx, "Stores")).expect(200);
		await entries.submit(mine).expect(200);
		expect((await entries.page()).rows.map((row) => row.name)).toContain(mine);
		// An empty link passes (not strict).
		await entries
			.save(await entries.create(), { ...receipt(ctx, "Stores"), toWarehouseId: null })
			.expect(200);

		expect((await doc(other.token, "Stock Entry").page()).rows.map((row) => row.name)).toContain(elsewhere);
		expect(await options(other.token, "Warehouse")).toContain("Finished Goods");
	});

	it("2. lists filter on the header; reading checks the child rows too", async () => {
		const ctx = await setup();
		const clerk = await user(ctx, ["Stock User"]);
		const mixed = await draft(ctx.token, "Stock Entry", receipt(ctx, "Stores", "Finished Goods"));
		await grant(ctx, { userId: clerk.id, allow: "Warehouse", forValue: ctx.warehouse("Stores") }).expect(200);
		const entries = doc(clerk.token, "Stock Entry");

		expect((await entries.page()).rows.map((row) => row.name)).toContain(mixed);
		expect((await entries.get(mixed).expect(403)).body.message).toBe(
			"You are not allowed to access this Stock Entry record because it is linked to Warehouse 'Finished Goods' " +
				"in row 1, field T Warehouse",
		);
	});

	it("3. a permission applicable to one doctype restricts only that doctype", async () => {
		const ctx = await setup();
		const seller = await user(ctx, ["Sales User"]);
		const customer = async (name: string) =>
			(
				await http()
					.post("/masters/Customer")
					.set(auth(ctx.token))
					.send({ customerName: `${name} ${uniq()}` })
					.expect(200)
			).body.id as string;
		const [a, b] = [await customer("A"), await customer("B")];
		const body = (customerId: string) => ({
			customerId,
			transactionDate: today(),
			deliveryDate: today(),
			items: [{ itemId: ctx.item.id, qty: "1", rate: "10", warehouseId: ctx.warehouse("Stores") }],
		});
		const order = await draft(ctx.token, "Sales Order", body(b));
		const quotation = await draft(ctx.token, "Quotation", { ...body(b), validTill: today() });
		await grant(ctx, {
			userId: seller.id,
			allow: "Customer",
			forValue: a,
			applicableFor: "Sales Order",
		}).expect(200);

		await doc(seller.token, "Sales Order").get(order).expect(403);
		expect((await doc(seller.token, "Sales Order").page()).rows.map((row) => row.name)).not.toContain(order);
		await doc(seller.token, "Quotation").get(quotation).expect(200);
	});

	it("4. a group allows its descendants unless it hides them", async () => {
		const ctx = await setup();
		const clerk = await user(ctx, ["Stock User"]);
		const all = ctx.warehouse("All Warehouses");
		const row = (await grant(ctx, { userId: clerk.id, allow: "Warehouse", forValue: all }).expect(200)).body;
		expect(await options(clerk.token, "Warehouse")).toEqual(
			expect.arrayContaining(["All Warehouses", "Stores", "Finished Goods"]),
		);
		await http()
			.put(`/masters/User Permission/${row.id}`)
			.set(auth(ctx.token))
			.send({ hideDescendants: true })
			.expect(200);
		expect(await options(clerk.token, "Warehouse")).toEqual(["All Warehouses"]);
	});

	it("5. masters: the record's own links decide what the user sees and makes", async () => {
		const ctx = await setup();
		const clerk = await user(ctx, ["Stock Manager"]);
		// Ids first: an await inside a supertest chain starts the request before the body is set.
		const nos = (await api.ids(ctx.token, "UOM"))("Nos");
		const service = (
			await http()
				.post("/masters/Item")
				.set(auth(ctx.token))
				.send({
					itemCode: `SVC-${uniq()}`,
					itemGroupId: ctx.itemGroup("Services"),
					stockUomId: nos,
					isStockItem: false,
				})
				.expect(200)
		).body;
		await grant(ctx, { userId: clerk.id, allow: "Item Group", forValue: ctx.itemGroup("Products") }).expect(
			200,
		);

		const items = await options(clerk.token, "Item");
		expect(items).toContain(ctx.item.code);
		expect(items).not.toContain(service.name);
		await http().get(`/masters/Item/${service.id}`).set(auth(clerk.token)).expect(403);
		await http()
			.post("/masters/Item")
			.set(auth(clerk.token))
			.send({
				itemCode: `SVC-${uniq()}`,
				itemGroupId: ctx.itemGroup("Services"),
				stockUomId: nos,
			})
			.expect(403);
	});

	it("6. rules for saving user permissions, and the user's own list", async () => {
		const ctx = await setup();
		const clerk = await user(ctx, ["Stock User"]);
		const stores = ctx.warehouse("Stores");
		const base = { userId: clerk.id, allow: "Warehouse", forValue: stores, isDefault: true };
		await grant(ctx, base).expect(200);
		expect((await grant(ctx, base).expect(400)).body.message).toBe("User permission already exists");
		expect(
			(await grant(ctx, { ...base, forValue: ctx.warehouse("Finished Goods") }).expect(400)).body.message,
		).toBe("Grace Hopper has already assigned default value for Warehouse.");
		await grant(ctx, { ...base, forValue: ctx.warehouse("Finished Goods"), isDefault: false }).expect(200);
		expect((await grant(ctx, { ...base, forValue: ctx.item.id }).expect(400)).body.message).toBe(
			"Warehouse does not exist",
		);
		await grant(ctx, { ...base, allow: "Stock Entry", isDefault: false }).expect(400);
		await grant(ctx, { ...base, applicableFor: "Nothing", isDefault: false }).expect(400);
		await http()
			.post("/masters/User Permission")
			.set(auth(clerk.token))
			.send({ ...base, isDefault: false, applicableFor: "Stock Entry" })
			.expect(403);

		const mine = (await http().get("/user-permissions/mine").set(auth(clerk.token)).expect(200)).body;
		expect(mine).toEqual(
			expect.arrayContaining([
				{ allow: "Warehouse", forValue: stores, applicableFor: null, isDefault: true },
				{
					allow: "Warehouse",
					forValue: ctx.warehouse("Finished Goods"),
					applicableFor: null,
					isDefault: false,
				},
			]),
		);
		const listed = (await http().get("/masters/User Permission").set(auth(ctx.token)).expect(200)).body;
		expect(listed).toEqual(
			expect.arrayContaining([expect.objectContaining({ user: "Grace Hopper", value: "Stores" })]),
		);
	});

	it("7. the workflow inbox and emails leave out documents the approver may not see", async () => {
		const ctx = await setup();
		const supplier = async () =>
			(
				await http()
					.post("/masters/Supplier")
					.set(auth(ctx.token))
					.send({ supplierName: `Supplier ${uniq()}` })
					.expect(200)
			).body.id as string;
		const [a, b] = [await supplier(), await supplier()];
		const manager = await user(ctx, ["Purchase Manager"]);
		await grant(ctx, { userId: manager.id, allow: "Supplier", forValue: a }).expect(200);
		const order = (supplierId: string) => ({
			supplierId,
			transactionDate: today(),
			scheduleDate: today(),
			items: [{ itemId: ctx.item.id, qty: "1", rate: "10", warehouseId: ctx.warehouse("Stores") }],
		});
		const forA = await draft(ctx.token, "Purchase Order", order(a));
		const forB = await draft(ctx.token, "Purchase Order", order(b));
		const before = mail.sent.length;
		await doc(ctx.token, "Purchase Order").step(forA, "Request Approval").expect(200);
		await doc(ctx.token, "Purchase Order").step(forB, "Request Approval").expect(200);

		const inbox = (await http().get("/workflow/actions").set(auth(manager.token)).expect(200)).body as {
			name: string;
		}[];
		expect(inbox.map((row) => row.name)).toContain(forA);
		expect(inbox.map((row) => row.name)).not.toContain(forB);
		const subjects = mail.sent
			.slice(before)
			.filter((m) => m.to === manager.email)
			.map((m) => m.subject);
		expect(subjects).toContain(`Purchase Order ${forA} is Pending Approval`);
		expect(subjects).not.toContain(`Purchase Order ${forB} is Pending Approval`);
	});

	it("8. company isolation", async () => {
		const a = await setup();
		const b = await setup();
		const clerk = await user(a, ["Stock User"]);
		const row = (
			await grant(a, { userId: clerk.id, allow: "Warehouse", forValue: a.warehouse("Stores") }).expect(200)
		).body;
		await http().get(`/masters/User Permission/${row.id}`).set(auth(b.token)).expect(404);
		await grant(b, { userId: clerk.id, allow: "Warehouse", forValue: b.warehouse("Stores") }).expect(400);
		const bClerk = await user(b, ["Stock User"]);
		await grant(b, { userId: bClerk.id, allow: "Warehouse", forValue: a.warehouse("Stores") }).expect(400);
	});
});
