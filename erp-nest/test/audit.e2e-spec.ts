import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth } from "./support/api";

describe("audit log read API (e2e)", () => {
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

	it("lists a document's trail in order, for a user with core read", async () => {
		const admin = await api.admin();
		const doc = await api.http().post("/documents/Stock Entry").set(auth(admin.token)).expect(200);
		await api
			.http()
			.post(`/documents/Stock Entry/${doc.body.name}/cancel`)
			.set(auth(admin.token))
			.expect(400);

		const res = await api
			.http()
			.get("/audit")
			.query({ entityType: "Stock Entry", entityId: doc.body.name })
			.set(auth(admin.token))
			.expect(200);
		expect(res.body.map((row: { action: string }) => row.action)).toEqual(["create"]);
		expect(res.body[0].actorId).toBeTruthy();
		// The history shows who acted by name.
		expect(res.body[0].actorName).toBe("Ada Lovelace");
	});

	it("users have a first and last name, both required; editing them renames the user in history", async () => {
		const admin = await api.admin();
		const body = {
			companyName: "No Names",
			country: "NG",
			currency: "NGN",
			email: `nn-${Date.now()}@acme.test`,
			password: "secret-pass-1",
		};
		const missing = await api.http().post("/auth/register").send(body).expect(422);
		expect(JSON.stringify(missing.body)).toContain("firstName");
		await api
			.http()
			.post("/auth/register")
			.send({ ...body, firstName: "Ada", lastName: "" })
			.expect(422);

		const users = (await api.http().get("/users").set(auth(admin.token)).expect(200)).body as {
			id: string;
			fullName: string;
		}[];
		expect(users[0].fullName).toBe("Ada Lovelace");
		await api
			.http()
			.put(`/users/${users[0].id}`)
			.set(auth(admin.token))
			.send({ firstName: "Augusta", lastName: "King" })
			.expect(200);
		await api
			.http()
			.put(`/users/${users[0].id}`)
			.set(auth(admin.token))
			.send({ firstName: "Augusta" })
			.expect(422);
		const doc = await api.http().post("/documents/Stock Entry").set(auth(admin.token)).expect(200);
		const trail = await api
			.http()
			.get("/audit")
			.query({ entityType: "Stock Entry", entityId: doc.body.name })
			.set(auth(admin.token))
			.expect(200);
		expect(trail.body[0].actorName).toBe("Augusta King");
	});

	it("is refused to users without core read, and is company scoped", async () => {
		const a = await api.admin();
		const b = await api.admin();
		const doc = await api.http().post("/documents/Stock Entry").set(auth(a.token)).expect(200);
		const query = { entityType: "Stock Entry", entityId: doc.body.name };

		const salesUser = await api.invite(a.token, [a.roleId("Sales User")]);
		await api.http().get("/audit").query(query).set(auth(salesUser.token)).expect(403);
		const fromB = await api.http().get("/audit").query(query).set(auth(b.token)).expect(200);
		expect(fromB.body).toEqual([]);
	});
});
