import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { env } from "../src/config/env";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth } from "./support/api";

// Cloudinary is stubbed at the HTTP layer, so these tests check the requests and the stored rows. Live uploads need
// real credentials in .env. The delete runs through the real Redis queue and worker.
const CLOUD = { name: "testcloud", key: "123", secret: "shh-secret" };

describe("files on Cloudinary (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let fetchSpy: jest.SpyInstance;
	const saved = { ...env };

	beforeAll(async () => {
		env.CLOUDINARY_CLOUD_NAME = CLOUD.name;
		env.CLOUDINARY_API_KEY = CLOUD.key;
		env.CLOUDINARY_API_SECRET = CLOUD.secret;
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
	});

	afterAll(async () => {
		fetchSpy?.mockRestore();
		await app.close();
		env.CLOUDINARY_CLOUD_NAME = saved.CLOUDINARY_CLOUD_NAME;
		env.CLOUDINARY_API_KEY = saved.CLOUDINARY_API_KEY;
		env.CLOUDINARY_API_SECRET = saved.CLOUDINARY_API_SECRET;
	});

	afterEach(() => {
		fetchSpy?.mockRestore();
	});

	// Stubs Cloudinary: uploads echo the public id back, and destroys succeed.
	function stubCloudinary() {
		fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			if (url.includes("/auto/upload")) {
				const publicId = (init?.body as FormData).get("public_id") as string;
				return new Response(
					JSON.stringify({ public_id: publicId, version: 1700000000, resource_type: "image" }),
					{
						status: 200,
					},
				);
			}
			return new Response(JSON.stringify({ result: "ok" }), { status: 200 });
		});
	}

	const pdf = (name = "invoice.pdf") => ({
		buffer: Buffer.from("%PDF-1.4 test"),
		name,
		type: "application/pdf",
	});

	const upload = (token: string, file = pdf(), fields: Record<string, string> = {}) => {
		let req = api.http().post("/files").set(auth(token));
		for (const [key, value] of Object.entries(fields)) {
			req = req.field(key, value);
		}
		return req.attach("file", file.buffer, { filename: file.name, contentType: file.type });
	};

	it("uploads under a company-prefixed public id and stores the row", async () => {
		stubCloudinary();
		const admin = await api.admin();
		const companyId = (await api.http().get("/company").set(auth(admin.token))).body.id;

		const res = await upload(admin.token).expect(200);
		expect(res.body.filename).toBe("invoice.pdf");

		const uploadCall = fetchSpy.mock.calls.find(([url]) => String(url).includes("/auto/upload"));
		expect(String(uploadCall?.[0])).toBe(`https://api.cloudinary.com/v1_1/${CLOUD.name}/auto/upload`);
		const form = (uploadCall?.[1]?.body as FormData).get("public_id") as string;
		expect(form.startsWith(`${companyId}/`)).toBe(true);
	});

	it("signs the delivery URL, and refuses other company's files", async () => {
		stubCloudinary();
		const a = await api.admin();
		const b = await api.admin();
		const file = await upload(a.token).expect(200);

		const url = await api.http().get(`/files/${file.body.id}`).set(auth(a.token)).expect(200);
		expect(url.body.url).toMatch(
			new RegExp(
				`^https://res\\.cloudinary\\.com/${CLOUD.name}/image/authenticated/s--[A-Za-z0-9_-]{8}--/v1700000000/`,
			),
		);
		await api.http().get(`/files/${file.body.id}`).set(auth(b.token)).expect(404);
	});

	it("refuses file types that are not allowed", async () => {
		stubCloudinary();
		const admin = await api.admin();
		await upload(admin.token, {
			buffer: Buffer.from("MZ"),
			name: "tool.exe",
			type: "application/x-msdownload",
		}).expect(400);
	});

	it("attaches to a document of the same company only", async () => {
		stubCloudinary();
		const a = await api.admin();
		const b = await api.admin();
		const doc = await api.http().post("/documents/Journal Entry").set(auth(a.token)).expect(200);

		await upload(a.token, pdf(), { doctype: "Journal Entry", docName: doc.body.name }).expect(200);
		const listed = await api
			.http()
			.get("/files")
			.query({ doctype: "Journal Entry", docName: doc.body.name })
			.set(auth(a.token))
			.expect(200);
		expect(listed.body).toHaveLength(1);

		await upload(b.token, pdf(), { doctype: "Journal Entry", docName: doc.body.name }).expect(404);
	});

	it("delete removes the row now and the worker deletes the Cloudinary asset", async () => {
		stubCloudinary();
		const admin = await api.admin();
		const file = await upload(admin.token).expect(200);

		await api.http().delete(`/files/${file.body.id}`).set(auth(admin.token)).expect(200);
		await api.http().get(`/files/${file.body.id}`).set(auth(admin.token)).expect(404);

		// The job runs in the worker. Wait for the destroy call.
		const deadline = Date.now() + 15000;
		let destroyed = false;
		while (!destroyed && Date.now() < deadline) {
			destroyed = fetchSpy.mock.calls.some(([url]) => String(url).endsWith(`/image/destroy`));
			if (!destroyed) await new Promise((resolve) => setTimeout(resolve, 200));
		}
		expect(destroyed).toBe(true);
	});

	it("a user without core delete cannot delete a file", async () => {
		stubCloudinary();
		const admin = await api.admin();
		const sales = await api.invite(admin.token, [admin.roleId("Sales User")]);
		const file = await upload(admin.token).expect(200);

		await api.http().delete(`/files/${file.body.id}`).set(auth(sales.token)).expect(403);
	});
});
