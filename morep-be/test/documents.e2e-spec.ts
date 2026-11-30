import { INestApplication } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { User } from "../src/modules/users/entities/user.entity";

const uniq = () => randomUUID().slice(0, 8);

describe("documents HTTP (e2e)", () => {
	let app: INestApplication;
	let dataSource: DataSource;
	let jwt: JwtService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		dataSource = app.get(DataSource);
		jwt = app.get(JwtService);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => request(app.getHttpServer());

	// Registers a company, verifies its admin, and returns a bearer token for that company.
	async function companyToken(): Promise<string> {
		const email = `doc-${uniq()}@acme.test`;
		await http()
			.post("/auth/register")
			.send({
				firstName: "Ada",
				lastName: "Lovelace",
				companyName: `Doc Co ${uniq()}`,
				country: "NG",
				currency: "NGN",
				email,
				password: "secret-pass-1",
			})
			.expect(200);
		const user = await dataSource.getRepository(User).findOneByOrFail({ email });
		const verify = await jwt.signAsync({ sub: user.id, purpose: "verify" });
		await http().post("/auth/verify-email").send({ token: verify }).expect(200);
		const login = await http().post("/auth/login").send({ email, password: "secret-pass-1" }).expect(200);
		return login.body.accessToken;
	}

	it("creates a draft and reads it back for the same company", async () => {
		const token = await companyToken();
		const created = await http()
			.post("/documents/Stock Entry")
			.set("Authorization", `Bearer ${token}`)
			.expect(200);
		expect(created.body.docstatus).toBe(0);

		const read = await http()
			.get(`/documents/Stock Entry/${created.body.name}`)
			.set("Authorization", `Bearer ${token}`)
			.expect(200);
		expect(read.body.name).toBe(created.body.name);
	});

	it("another company's document is a 404, not a leak", async () => {
		const tokenA = await companyToken();
		const tokenB = await companyToken();
		const doc = await http()
			.post("/documents/Stock Entry")
			.set("Authorization", `Bearer ${tokenA}`)
			.expect(200);

		await http()
			.get(`/documents/Stock Entry/${doc.body.name}`)
			.set("Authorization", `Bearer ${tokenB}`)
			.expect(404);
	});

	it("requires a token", async () => {
		await http().post("/documents/Stock Entry").expect(401);
	});
});
