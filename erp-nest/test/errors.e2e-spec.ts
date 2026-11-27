import { Controller, Get, INestApplication, RequestMethod } from "@nestjs/common";
import { HTTP_CODE_METADATA, METHOD_METADATA } from "@nestjs/common/constants";
import { DiscoveryService, MetadataScanner } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { QueryFailedError } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth } from "./support/api";

// A route that fails the way a bug or a database fault would, to check what leaks.
@Controller("test-faults")
class FaultController {
	@Get("error")
	error() {
		throw new Error("connection string postgres://secret@db:5432 refused");
	}

	@Get("query")
	query() {
		throw new QueryFailedError("SELECT * FROM users", [], new Error('relation "users" does not exist'));
	}
}

const ERROR_KEYS = ["error", "message", "statusCode"];

// The API's error standard (src/common/errors.ts): 200 for every success; 400 business rules, 401, 403, 404,
// 422 validation with field errors, 500 for the unexpected; one shape for all of them; nothing internal leaks.
describe("error standard (e2e)", () => {
	let app: INestApplication;
	let api: Api;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({
			imports: [AppModule],
			controllers: [FaultController],
		}).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();
	const shape = (body: Record<string, unknown>) =>
		Object.keys(body)
			.filter((key) => key !== "errors")
			.sort();

	it("every route answers 200 on success, whatever it does", () => {
		const discovery = app.get(DiscoveryService);
		const scanner = app.get(MetadataScanner);
		const offenders: string[] = [];
		for (const wrapper of discovery.getControllers()) {
			const instance = wrapper.instance as Record<string, unknown> | undefined;
			if (!instance) continue;
			const prototype = Object.getPrototypeOf(instance);
			for (const method of scanner.getAllMethodNames(prototype)) {
				const handler = prototype[method];
				const verb = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
				if (verb === undefined) continue;
				const code = Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined;
				// GET, PUT and DELETE default to 200; POST defaults to 201, so it must say 200.
				const effective = code ?? (verb === RequestMethod.POST ? 201 : 200);
				if (effective !== 200) offenders.push(`${wrapper.name}.${method} -> ${effective}`);
			}
		}
		expect(offenders).toEqual([]);
	});

	it("creates and deletes answer 200", async () => {
		const admin = await api.admin();
		const created = await http()
			.post("/masters/Customer")
			.set(auth(admin.token))
			.send({ customerName: "Zed" })
			.expect(200);
		await http().delete(`/masters/Customer/${created.body.id}`).set(auth(admin.token)).expect(200);
	});

	it("422: request validation, with a message per field", async () => {
		const res = await http().post("/auth/register").send({ email: "not-an-email" }).expect(422);
		expect(shape(res.body)).toEqual(ERROR_KEYS);
		expect(res.body.error).toBe("Validation Error");
		expect(res.body.errors).toEqual(
			expect.arrayContaining([
				{ field: "firstName", message: "This field is required" },
				{ field: "companyName", message: "This field is required" },
				expect.objectContaining({ field: "email" }),
			]),
		);

		const admin = await api.admin();
		const masters = await http()
			.post("/masters/Item")
			.set(auth(admin.token))
			.send({ itemCode: "X" })
			.expect(422);
		expect(masters.body.errors).toEqual(
			expect.arrayContaining([{ field: "itemGroupId", message: "This field is required" }]),
		);
		// Nest's own checks are validation failures too, without parser internals.
		const badId = await http().get("/masters/Item/not-an-id").set(auth(admin.token)).expect(422);
		expect(badId.body.errors).toEqual([{ field: "request", message: "The id in the address is not valid" }]);
		const badJson = await http()
			.post("/auth/login")
			.set("Content-Type", "application/json")
			.send('{"email": ')
			.expect(422);
		expect(badJson.body.errors).toEqual([
			{ field: "request", message: "The request body is not valid JSON" },
		]);
	});

	it("400: a business rule, with a message the user can act on", async () => {
		const admin = await api.admin();
		const duplicate = await http()
			.post("/auth/register")
			.send({
				firstName: "Ada",
				lastName: "Lovelace",
				companyName: "Again",
				country: "NG",
				currency: "NGN",
				email: admin.email,
				password: "secret-pass-1",
			})
			.expect(400);
		expect(duplicate.body).toEqual({
			statusCode: 400,
			error: "Bad Request",
			message: "Email is already registered",
		});
		const order = await http().post("/documents/Purchase Order").set(auth(admin.token)).expect(200);
		const conflict = await http()
			.post(`/documents/Purchase Order/${order.body.name}/approve`)
			.set(auth(admin.token))
			.expect(400);
		expect(conflict.body.message).toContain("Save the Purchase Order first");
	});

	it("401, 403 and 404 keep their meaning and the same shape", async () => {
		const unauthorised = await http().get("/company").expect(401);
		expect(shape(unauthorised.body)).toEqual(ERROR_KEYS);
		const admin = await api.admin();
		const salesUser = await api.invite(admin.token, [admin.roleId("Sales User")]);
		const forbidden = await http().post("/documents/Purchase Invoice").set(auth(salesUser.token)).expect(403);
		expect(forbidden.body).toMatchObject({ statusCode: 403, error: "Forbidden" });
		const missing = await http()
			.get("/masters/Item/00000000-0000-4000-8000-000000000000")
			.set(auth(admin.token))
			.expect(404);
		expect(missing.body).toEqual({ statusCode: 404, error: "Not Found", message: "Item not found" });
	});

	it("500: an unexpected error says nothing about what went wrong inside", async () => {
		for (const path of ["/test-faults/error", "/test-faults/query"]) {
			const res = await http().get(path).expect(500);
			expect(res.body).toEqual({
				statusCode: 500,
				error: "Internal Server Error",
				message: expect.stringContaining("Something went wrong on our side"),
			});
			expect(JSON.stringify(res.body)).not.toMatch(/postgres|secret|relation|SELECT|stack/i);
		}
	});
});
