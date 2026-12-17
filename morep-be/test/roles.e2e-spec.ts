import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";

const uniq = () => randomUUID().slice(0, 8);

describe("roles and permissions (e2e)", () => {
	let app: INestApplication;
	let mail: MailService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		mail = app.get(MailService);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => request(app.getHttpServer());
	const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

	// Verifies the latest email sent to an address, from the in-app mail store.
	async function verifyLatest(email: string): Promise<void> {
		const message = [...mail.sent].reverse().find((m) => m.to === email);
		const link = message?.text.match(/https?:\/\/\S+/)?.[0] as string;
		const token = decodeURIComponent(new URL(link).searchParams.get("token") as string);
		await http().post("/auth/verify-email").send({ token }).expect(200);
	}

	async function signIn(email: string, password: string): Promise<string> {
		const res = await http().post("/auth/login").send({ email, password }).expect(200);
		return res.body.accessToken;
	}

	// A company with its System Manager signed in.
	async function adminCompany() {
		const email = `sm-${uniq()}@acme.test`;
		await http()
			.post("/auth/register")
			.send({
				firstName: "Ada",
				lastName: "Lovelace",
				companyName: `Roles Co ${uniq()}`,
				country: "NG",
				currency: "NGN",
				email,
				password: "secret-pass-1",
			})
			.expect(200);
		await verifyLatest(email);
		const token = await signIn(email, "secret-pass-1");
		const roles = (await http().get("/roles").set(auth(token)).expect(200)).body as {
			id: string;
			name: string;
		}[];
		const systemManager = roles.find((r) => r.name === "System Manager");
		return { token, email, roles, systemManagerId: systemManager?.id as string };
	}

	// Invites a user with the given role ids and returns a signed-in token for them.
	async function invite(adminToken: string, roleIds: string[], password = "secret-pass-1") {
		const email = `user-${uniq()}@acme.test`;
		await http()
			.post("/users")
			.set(auth(adminToken))
			.send({ firstName: "Grace", lastName: "Hopper", email, password, roleIds })
			.expect(200);
		await verifyLatest(email);
		return { email, token: await signIn(email, password) };
	}

	it("registration seeds ERPNext's default roles, and the admin is a System Manager", async () => {
		const admin = await adminCompany();
		const names = admin.roles.map((r) => r.name);
		expect(names).toEqual(
			expect.arrayContaining([
				"System Manager",
				"Accounts Manager",
				"Sales User",
				"Stock User",
				"Asset Manager",
			]),
		);
		const me = await http().get("/users/me/permissions").set(auth(admin.token)).expect(200);
		const everything = me.body.map((grant: { resource: string }) => grant.resource).sort();
		expect(everything).toEqual(
			[
				"accounts",
				"assets",
				"buying",
				"core",
				"manufacturing",
				"projects",
				"selling",
				"setup",
				"stock",
			].sort(),
		);
	});

	it("a user without a permission gets 403, and one with it gets through", async () => {
		const admin = await adminCompany();
		const stockUser = admin.roles.find((r) => r.name === "Stock User") as { id: string };
		const user = await invite(admin.token, [stockUser.id]);

		// Stock User can create a Stock Entry, but not a Journal Entry (accounts).
		await http().post("/documents/Stock Entry").set(auth(user.token)).expect(200);
		await http().post("/documents/Journal Entry").set(auth(user.token)).expect(403);
		// Stock User cannot manage users or roles.
		await http().get("/users").set(auth(user.token)).expect(403);
		await http().get("/roles").set(auth(user.token)).expect(403);
	});

	it("the user's own permissions reflect their roles", async () => {
		const admin = await adminCompany();
		const salesUser = admin.roles.find((r) => r.name === "Sales User") as { id: string };
		const user = await invite(admin.token, [salesUser.id]);

		const res = await http().get("/users/me/permissions").set(auth(user.token)).expect(200);
		const selling = res.body.find((grant: { resource: string }) => grant.resource === "selling");
		// ERPNext's Sales User: submits and cancels selling documents (not approve), and reads accounts.
		expect(selling.actions.sort()).toEqual(["cancel", "create", "delete", "read", "submit", "write"]);
		expect(res.body.find((grant: { resource: string }) => grant.resource === "accounts").actions).toEqual([
			"read",
		]);
		expect(res.body.find((grant: { resource: string }) => grant.resource === "stock")).toBeUndefined();
	});

	it("changing a role's permissions takes effect on the next request", async () => {
		const admin = await adminCompany();
		const cashier = await http()
			.post("/roles")
			.set(auth(admin.token))
			.send({ name: "Cashier", grants: [{ resource: "accounts", actions: ["read"] }] })
			.expect(200);
		const user = await invite(admin.token, [cashier.body.id]);

		await http().post("/documents/Journal Entry").set(auth(user.token)).expect(403);
		await http()
			.put(`/roles/${cashier.body.id}/permissions`)
			.set(auth(admin.token))
			.send({ grants: [{ resource: "accounts", actions: ["read", "create"] }] })
			.expect(200);
		await http().post("/documents/Journal Entry").set(auth(user.token)).expect(200);
	});

	it("System Manager cannot be changed", async () => {
		const admin = await adminCompany();
		await http()
			.put(`/roles/${admin.systemManagerId}/permissions`)
			.set(auth(admin.token))
			.send({ grants: [] })
			.expect(400);
	});

	it("a company always keeps at least one System Manager", async () => {
		const admin = await adminCompany();
		const salesUser = admin.roles.find((r) => r.name === "Sales User") as { id: string };
		const me = await http().get("/users").set(auth(admin.token)).expect(200);
		const self = me.body.find((u: { email: string }) => u.email === admin.email) as { id: string };

		await http()
			.put(`/users/${self.id}/roles`)
			.set(auth(admin.token))
			.send({ roleIds: [salesUser.id] })
			.expect(400);
	});

	it("roles from another company cannot be assigned", async () => {
		const a = await adminCompany();
		const b = await adminCompany();
		const bRole = b.roles.find((r) => r.name === "Sales User") as { id: string };

		await http()
			.post("/users")
			.set(auth(a.token))
			.send({
				firstName: "Grace",
				lastName: "Hopper",
				email: `cross-${uniq()}@acme.test`,
				password: "secret-pass-1",
				roleIds: [bRole.id],
			})
			.expect(400);
	});

	it("management routes need a token", async () => {
		await http().get("/roles").expect(401);
		await http().get("/users").expect(401);
	});
});
