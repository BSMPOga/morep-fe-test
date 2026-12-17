import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth } from "./support/api";

// List screens and link pickers read pages from the server: filters, order, paging and counts happen in the
// database, for masters, users and roles.
describe("list pages and picker search (e2e)", () => {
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

	type Row = Record<string, unknown> & { id: string; name: string };
	const get = async (token: string, path: string, query: object = {}, status = 200) =>
		(await api.http().get(path).query(query).set(auth(token)).expect(status)).body;
	const page = (token: string, doctype: string, query: object = {}, status = 200) =>
		get(token, `/masters/${doctype}/page`, query, status) as Promise<{ rows: Row[]; total: number }>;
	const names = (rows: Row[]) => rows.map((row) => row.name);

	it("pages a master list with the count of every match, without overlap", async () => {
		const admin = await api.admin();
		const first = await page(admin.token, "UOM", { limit: 2, order: "name" });
		const second = await page(admin.token, "UOM", { limit: 2, offset: 2, order: "name" });
		expect(first.total).toBeGreaterThan(4);
		expect(second.total).toBe(first.total);
		const four = [...names(first.rows), ...names(second.rows)];
		expect(new Set(four).size).toBe(4);
		expect([...four].sort((a, b) => a.localeCompare(b))).toEqual(four);
		const all = await page(admin.token, "UOM", { limit: 500 });
		expect(all.rows).toHaveLength(first.total);
	});

	it("filters masters by text, Yes or No, and a link's name; refuses fields it cannot filter", async () => {
		const admin = await api.admin();
		const groups = await page(admin.token, "Item Group", { name: "PROD" });
		expect(names(groups.rows)).toEqual(["Products"]);
		const onlyGroups = await page(admin.token, "Item Group", { isGroup: "Yes" });
		expect(onlyGroups.rows.every((row) => row.isGroup === true)).toBe(true);
		expect(onlyGroups.total).toBeGreaterThan(0);

		const item = await api.stockItem(admin.token);
		const byGroup = await page(admin.token, "Item", { itemGroup: "produ" });
		expect(byGroup.rows.map((row) => row.id)).toContain(item.id);
		// Rows carry each link's name beside its id, as the old list did.
		expect(byGroup.rows.find((row) => row.id === item.id)?.itemGroup).toBe("Products");
		expect((await page(admin.token, "Item", { itemGroup: "nothing like it" })).total).toBe(0);
		expect((await page(admin.token, "Item", { name: "%" })).total).toBe(0);

		await page(admin.token, "Item", { nope: "x" }, 422);
		await page(admin.token, "Item Group", { isGroup: "maybe" }, 422);
		await page(admin.token, "Item", { parent: "root" }, 422);
		await page(admin.token, "Item", { limit: 501 }, 422);
	});

	it("reads a tree one level at a time", async () => {
		const admin = await api.admin();
		const roots = await page(admin.token, "Item Group", { parent: "root", order: "name" });
		expect(names(roots.rows)).toEqual(["All Item Groups"]);
		const children = await page(admin.token, "Item Group", { parent: roots.rows[0].id, order: "name" });
		expect(names(children.rows)).toContain("Products");
		expect(children.rows.every((row) => row.parentItemGroupId === roots.rows[0].id)).toBe(true);
	});

	it("searches link options by name, or fetches given ids, only in the caller's company", async () => {
		const a = await api.admin();
		const b = await api.admin();
		const sales = (await get(a.token, "/masters/Account/options", { q: "sales" })) as Row[];
		expect(sales.length).toBeGreaterThan(0);
		expect(sales.every((row) => row.name.toLowerCase().includes("sales"))).toBe(true);
		// Only the fields pickers filter by, read straight from the table.
		expect(Object.keys(sales[0]).sort()).toEqual(
			["accountType", "disabled", "id", "isGroup", "name", "rootType"].sort(),
		);

		const byId = (await get(a.token, "/masters/Account/options", { ids: sales[0].id })) as Row[];
		expect(byId).toEqual([sales[0]]);
		expect(await get(b.token, "/masters/Account/options", { ids: sales[0].id })).toEqual([]);

		const firstFifty = (await get(a.token, "/masters/UOM/options")) as Row[];
		expect(firstFifty).toHaveLength(50);
		const next = (await get(a.token, "/masters/UOM/options", { offset: 50, limit: 10 })) as Row[];
		expect(next.some((row) => firstFifty.some((seen) => seen.id === row.id))).toBe(false);
		await get(a.token, "/masters/UOM/options", { limit: 201 }, 422);
		await get(a.token, "/masters/UOM/options", { ids: "not-an-id" }, 422);
	});

	it("pages, filters and finds users; their picker searches by name or email", async () => {
		const admin = await api.admin();
		const other = await api.admin();
		const invited = await api.invite(admin.token, [admin.roleId("Stock User")]);
		await api.invite(admin.token, [admin.roleId("Accounts User")]);
		const users = (query: object, status = 200) =>
			get(admin.token, "/users/page", query, status) as Promise<{ rows: Row[]; total: number }>;

		expect((await users({})).total).toBe(3);
		expect((await users({ fullName: "grace hop" })).total).toBe(2);
		const one = await users({ email: invited.email });
		expect(one.rows.map((row) => row.email)).toEqual([invited.email]);
		expect(one.rows[0].roles).toEqual([{ id: admin.roleId("Stock User"), name: "Stock User" }]);
		expect((await users({ status: "Active" })).total).toBe(3);
		expect((await users({ status: "Awaiting verification" })).total).toBe(0);
		const newest = await users({ limit: 1 });
		const oldest = await users({ limit: 1, order: "oldest" });
		expect(newest.rows[0].id).not.toBe(oldest.rows[0].id);
		await users({ status: "Gone" }, 422);
		await users({ roles: "x" }, 422);

		const id = one.rows[0].id;
		expect((await get(admin.token, `/users/${id}`)).email).toBe(invited.email);
		await get(other.token, `/users/${id}`, {}, 404);

		const options = (await get(admin.token, "/users/options", { q: invited.email })) as Row[];
		expect(options).toEqual([{ id, name: "Grace Hopper" }]);
		expect(await get(admin.token, "/users/options", { ids: id })).toEqual([{ id, name: "Grace Hopper" }]);
		expect(await get(other.token, "/users/options", { ids: id })).toEqual([]);
	});

	it("pages, filters and finds roles; their picker searches by name", async () => {
		const admin = await api.admin();
		const other = await api.admin();
		const roles = (query: object, status = 200) =>
			get(admin.token, "/roles/page", query, status) as Promise<{ rows: Row[]; total: number }>;
		const all = await roles({ limit: 500 });
		// Only System Manager is a system role; the other seeded roles can be edited.
		expect(names((await roles({ type: "System" })).rows)).toEqual(["System Manager"]);
		expect((await roles({ type: "Custom" })).total).toBe(all.total - 1);
		const manager = await roles({ name: "system man" });
		expect(names(manager.rows)).toEqual(["System Manager"]);
		expect(manager.rows[0].grants).toEqual(expect.any(Array));
		await roles({ type: "Other" }, 422);

		const id = admin.roleId("Stock User");
		expect((await get(admin.token, `/roles/${id}`)).name).toBe("Stock User");
		await get(other.token, `/roles/${id}`, {}, 404);
		expect(await get(admin.token, "/roles/options", { q: "stock us" })).toEqual([{ id, name: "Stock User" }]);
		expect(await get(other.token, "/roles/options", { ids: id })).toEqual([]);
	});

	it("needs read rights for list pages, but any signed-in user may search pickers", async () => {
		const admin = await api.admin();
		const stockUser = await api.invite(admin.token, [admin.roleId("Stock User")]);
		await get(stockUser.token, "/users/page", {}, 403);
		await get(stockUser.token, "/roles/page", {}, 403);
		await get(stockUser.token, "/masters/Account/page", {}, 403);
		expect((await get(stockUser.token, "/masters/Account/options", { q: "cash" })).length).toBeGreaterThan(0);
	});
});
