import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { env } from "../src/config/env";
import { User } from "../src/modules/users/entities/user.entity";
import { MailService } from "../src/modules/mail/mail.service";

const uniq = () => randomUUID().slice(0, 8);

describe("verification email (e2e)", () => {
	let app: INestApplication;
	let dataSource: DataSource;
	let mail: MailService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		dataSource = app.get(DataSource);
		mail = app.get(MailService);
	});

	afterAll(async () => {
		await app.close();
	});

	afterEach(() => {
		jest.restoreAllMocks();
		env.MAIL_TRANSPORT = "memory";
	});

	const http = () => request(app.getHttpServer());
	const registration = (email: string) => ({
		firstName: "Ada",
		lastName: "Lovelace",
		companyName: `Mail Co ${uniq()}`,
		country: "NG",
		currency: "NGN",
		email,
		password: "secret-pass-1",
	});

	it("registration sends one verification email whose link verifies the account", async () => {
		const email = `mail-${uniq()}@acme.test`;
		const before = mail.sent.length;
		await http().post("/auth/register").send(registration(email)).expect(200);

		const sent = mail.sent.slice(before);
		expect(sent).toHaveLength(1);
		expect(sent[0].to).toBe(email);
		expect(sent[0].subject).toContain("Verify your email");

		const link = sent[0].text.match(/https?:\/\/\S+/)?.[0];
		expect(link).toContain(`${env.FRONTEND_URL}/verify-email?token=`);
		const token = decodeURIComponent(new URL(link as string).searchParams.get("token") as string);

		await http().post("/auth/verify-email").send({ token }).expect(200);
		await http().post("/auth/login").send({ email, password: "secret-pass-1" }).expect(200);
	});

	it("sends through ZeptoMail with the documented request shape", async () => {
		env.MAIL_TRANSPORT = "zeptomail";
		env.ZEPTOMAIL_TOKEN = "test-token";
		env.MAIL_FROM_ADDRESS = "no-reply@erp.test";
		env.MAIL_FROM_NAME = "Morep";
		const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));

		await mail.send({ to: "admin@acme.test", subject: "Hi", html: "<p>Hi</p>", text: "Hi" });

		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(env.ZEPTOMAIL_API_URL);
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>).Authorization).toBe("Zoho-enczapikey test-token");
		expect(JSON.parse(init.body as string)).toEqual({
			from: { address: "no-reply@erp.test", name: "Morep" },
			to: [{ email_address: { address: "admin@acme.test" } }],
			subject: "Hi",
			htmlbody: "<p>Hi</p>",
			textbody: "Hi",
		});
		env.ZEPTOMAIL_TOKEN = "";
		env.MAIL_FROM_ADDRESS = "";
	});

	it("if the email cannot be sent, registration is rolled back", async () => {
		env.MAIL_TRANSPORT = "zeptomail";
		env.ZEPTOMAIL_TOKEN = "";
		const email = `rollback-${uniq()}@acme.test`;

		await http().post("/auth/register").send(registration(email)).expect(400);
		expect(await dataSource.getRepository(User).countBy({ email })).toBe(0);
	});
});
