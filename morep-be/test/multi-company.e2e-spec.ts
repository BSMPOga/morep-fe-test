import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Multi-company. Scenario numbers match docs/modules/multi-company.md.
describe("multi-company (e2e)", () => {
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
	const roleIds = async (token: string) =>
		(await http().get("/roles").set(auth(token)).expect(200)).body as { id: string; name: string }[];
	const roleId = async (token: string, name: string) =>
		(await roleIds(token)).find((role) => role.name === name)?.id as string;
	const userId = async (email: string) =>
		((await db.query(`SELECT id FROM users WHERE email = $1`, [email])) as { id: string }[])[0].id;

	async function child(token: string) {
		const res = await http()
			.post("/company/children")
			.set(auth(token))
			.send({ companyName: `Child ${uniq()}`, country: "NG", currency: "NGN" })
			.expect(200);
		return res.body as { id: string; name: string; parentCompanyId: string };
	}

	const switchTo = async (token: string, companyId: string) =>
		(await http().post("/auth/switch-company").set(auth(token)).send({ companyId }).expect(200)).body
			.accessToken as string;

	it("1. creates a seeded child company that its parent's System Manager can open", async () => {
		const admin = await api.admin();
		const sub = await child(admin.token);
		expect(sub.parentCompanyId).toBe(admin.companyId);

		const children = (await http().get("/company/children").set(auth(admin.token)).expect(200)).body;
		expect(children.map((c: { id: string }) => c.id)).toEqual([sub.id]);
		const mine = (await http().get("/company/mine").set(auth(admin.token)).expect(200)).body as {
			id: string;
			current: boolean;
		}[];
		expect(mine.find((c) => c.id === admin.companyId)?.current).toBe(true);
		expect(mine.map((c) => c.id)).toContain(sub.id);

		const childToken = await switchTo(admin.token, sub.id);
		expect((await http().get("/company").set(auth(childToken)).expect(200)).body.id).toBe(sub.id);
		// Seeded like a registered company: roles, warehouses, and the admin as an inherited System Manager.
		expect((await roleIds(childToken)).map((role) => role.name)).toContain("System Manager");
		expect((await api.ids(childToken, "Warehouse"))("Stores")).toBeTruthy();
		const users = (await http().get("/users").set(auth(childToken)).expect(200)).body as {
			email: string;
			inherited: boolean;
		}[];
		expect(users).toEqual([expect.objectContaining({ email: admin.email, inherited: true })]);

		// A non-manager cannot create one.
		const clerk = await api.invite(admin.token, [admin.roleId("Sales User")]);
		await http()
			.post("/company/children")
			.set(auth(clerk.token))
			.send({ companyName: `Child ${uniq()}`, country: "NG", currency: "NGN" })
			.expect(403);
		// Duplicate names are refused.
		await http()
			.post("/company/children")
			.set(auth(admin.token))
			.send({ companyName: sub.name, country: "NG", currency: "NGN" })
			.expect(400);
	});

	it("2. a parent System Manager inherits every company below; losing the role removes the access", async () => {
		const admin = await api.admin();
		const sub = await child(admin.token);
		const grandchild = await child(await switchTo(admin.token, sub.id));
		await switchTo(admin.token, admin.companyId);

		const other = await api.invite(admin.token, [admin.roleId("Sales User")]);
		await http().post("/auth/switch-company").set(auth(other.token)).send({ companyId: sub.id }).expect(403);

		const otherId = await userId(other.email);
		await http()
			.put(`/users/${otherId}/roles`)
			.set(auth(admin.token))
			.send({ roleIds: [admin.roleId("System Manager")] })
			.expect(200);
		const inGrandchild = await switchTo(other.token, grandchild.id);
		expect((await http().get("/users").set(auth(inGrandchild)).expect(200)).body).toHaveLength(2);

		await http()
			.put(`/users/${otherId}/roles`)
			.set(auth(admin.token))
			.send({ roleIds: [admin.roleId("Sales User")] })
			.expect(200);
		// The token for the grandchild is refused at once; switching there is refused too.
		await http().get("/company").set(auth(inGrandchild)).expect(401);
		await http().post("/auth/switch-company").set(auth(other.token)).send({ companyId: sub.id }).expect(403);
	});

	it("3. a child's own admin cannot reach the parent or change the child's modules", async () => {
		const admin = await api.admin();
		const sub = await child(admin.token);
		const childToken = await switchTo(admin.token, sub.id);
		const local = await api.invite(childToken, [await roleId(childToken, "System Manager")]);
		// The invite opened the child: it is the local admin's only company.
		expect((await http().get("/company").set(auth(local.token)).expect(200)).body.id).toBe(sub.id);
		await http()
			.post("/auth/switch-company")
			.set(auth(local.token))
			.send({ companyId: admin.companyId })
			.expect(403);
		await http()
			.put(`/company/${sub.id}/modules`)
			.set(auth(local.token))
			.send({ disabledModules: ["stock"] })
			.expect(403);
		await http()
			.put(`/company/${admin.companyId}/modules`)
			.set(auth(local.token))
			.send({ disabledModules: ["stock"] })
			.expect(403);
		// A company's admin cannot lose the last System Manager of a top-level company either.
		await http()
			.put(`/users/${await userId(admin.email)}/roles`)
			.set(auth(admin.token))
			.send({ roleIds: [admin.roleId("Sales User")] })
			.expect(400);
	});

	it("4. switching a module off refuses its API and hides it from the user's permissions", async () => {
		const admin = await api.admin();
		const sub = await child(admin.token);
		const childToken = await switchTo(admin.token, sub.id);
		const page = (token: string) => http().get("/masters/Workstation/page").set(auth(token));
		await page(childToken).expect(200);

		await http()
			.put(`/company/${sub.id}/modules`)
			.set(auth(admin.token))
			.send({ disabledModules: ["manufacturing", "manufacturing"] })
			.expect(200);
		await page(childToken).expect(403);
		const grants = (await http().get("/users/me/permissions").set(auth(childToken)).expect(200)).body as {
			resource: string;
		}[];
		expect(grants.map((grant) => grant.resource)).not.toContain("manufacturing");
		expect(grants.map((grant) => grant.resource)).toContain("stock");
		// core and setup cannot be switched off.
		await http()
			.put(`/company/${sub.id}/modules`)
			.set(auth(admin.token))
			.send({ disabledModules: ["core"] })
			.expect(422);

		// A top-level company sets its own.
		await http()
			.put(`/company/${admin.companyId}/modules`)
			.set(auth(admin.token))
			.send({ disabledModules: ["projects"] })
			.expect(200);
		await http().get("/masters/Project Type/page").set(auth(admin.token)).expect(403);

		await http()
			.put(`/company/${sub.id}/modules`)
			.set(auth(admin.token))
			.send({ disabledModules: [] })
			.expect(200);
		await page(childToken).expect(200);
	});

	it("5. adds and removes members within the tree only", async () => {
		const admin = await api.admin();
		const sub = await child(admin.token);
		const childToken = await switchTo(admin.token, sub.id);
		const salesUser = await roleId(childToken, "Sales User");

		const clerk = await api.invite(admin.token, [admin.roleId("Stock User")]);
		const clerkId = await userId(clerk.email);
		await http()
			.post("/users/add-existing")
			.set(auth(childToken))
			.send({ email: clerk.email, roleIds: [salesUser] })
			.expect(200);
		await http()
			.post("/users/add-existing")
			.set(auth(childToken))
			.send({ email: clerk.email, roleIds: [salesUser] })
			.expect(400);
		const clerkInChild = await switchTo(clerk.token, sub.id);
		const me = (await http().get(`/users/${clerkId}`).set(auth(childToken)).expect(200)).body;
		expect(me.roles.map((role: { name: string }) => role.name)).toEqual(["Sales User"]);

		// A user of an unrelated company is refused with the same message as a fresh email.
		const stranger = await api.admin();
		const refused = await http()
			.post("/users/add-existing")
			.set(auth(childToken))
			.send({ email: stranger.email, roleIds: [salesUser] })
			.expect(400);
		expect(refused.body.message).toBe("Email is already registered");

		// Inherited members cannot be removed; nor can a user leave their only company.
		await http()
			.delete(`/users/${await userId(admin.email)}/membership`)
			.set(auth(childToken))
			.expect(400);
		const loner = await api.invite(admin.token, [admin.roleId("Stock User")]);
		await http()
			.delete(`/users/${await userId(loner.email)}/membership`)
			.set(auth(admin.token))
			.expect(400);

		await http().delete(`/users/${clerkId}/membership`).set(auth(childToken)).expect(200);
		await http().get("/company").set(auth(clerkInChild)).expect(401);
		await http().get(`/users/${clerkId}`).set(auth(childToken)).expect(404);
	});

	it("6. login opens the company the user last switched to", async () => {
		const admin = await api.admin();
		const sub = await child(admin.token);
		await switchTo(admin.token, sub.id);
		const token = await api.signIn(admin.email, "secret-pass-1");
		expect((await http().get("/company").set(auth(token)).expect(200)).body.id).toBe(sub.id);
	});
});
