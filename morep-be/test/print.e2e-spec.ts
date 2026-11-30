import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { env } from "../src/config/env";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth } from "./support/api";

describe("document PDF (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	const savedChrome = env.PDF_CHROME_PATH;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
	});

	afterAll(async () => {
		env.PDF_CHROME_PATH = savedChrome;
		await app.close();
	});

	it("renders a submitted journal entry as a PDF", async () => {
		env.PDF_CHROME_PATH = savedChrome;
		const admin = await api.admin();
		const account = await api.ids(admin.token, "Account");
		const doc = await api.http().post("/documents/Journal Entry").set(auth(admin.token)).expect(200);
		await api
			.http()
			.put(`/documents/Journal Entry/${doc.body.name}`)
			.set(auth(admin.token))
			.send({
				postingDate: "2026-11-05",
				currency: "NGN",
				lines: [
					{ accountId: account("Cash"), debit: "100.00", credit: "0" },
					{ accountId: account("Sales"), debit: "0", credit: "100.00" },
				],
			})
			.expect(200);

		const res = await api
			.http()
			.get(`/documents/Journal Entry/${doc.body.name}/pdf`)
			.set(auth(admin.token))
			.buffer(true)
			.parse((response, callback) => {
				const chunks: Buffer[] = [];
				response.on("data", (chunk: Buffer) => chunks.push(chunk));
				response.on("end", () => callback(null, Buffer.concat(chunks)));
			})
			.expect(200);
		expect(res.headers["content-type"]).toContain("application/pdf");
		expect((res.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
	});

	it("is refused when no Chromium is configured", async () => {
		env.PDF_CHROME_PATH = "";
		const admin = await api.admin();
		const doc = await api.http().post("/documents/Stock Entry").set(auth(admin.token)).expect(200);
		await api.http().get(`/documents/Stock Entry/${doc.body.name}/pdf`).set(auth(admin.token)).expect(400);
	});

	it("another company's document cannot be printed", async () => {
		env.PDF_CHROME_PATH = savedChrome;
		const a = await api.admin();
		const b = await api.admin();
		const doc = await api.http().post("/documents/Stock Entry").set(auth(a.token)).expect(200);
		await api.http().get(`/documents/Stock Entry/${doc.body.name}/pdf`).set(auth(b.token)).expect(404);
	});
});
