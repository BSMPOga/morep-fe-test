import { INestApplication } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import Decimal from "decimal.js";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { GlLedgerService } from "../src/modules/platform/gl-ledger.service";
import { User } from "../src/modules/users/entities/user.entity";

// Runs against erp_test (see jest.setup.ts). Each test uses fresh company names and emails, so nothing needs cleaning up.

const uniq = () => randomUUID().slice(0, 8);
const today = () => new Date().toISOString().slice(0, 10);

describe("core (e2e)", () => {
	let app: INestApplication;
	let dataSource: DataSource;
	let jwt: JwtService;
	let ledger: GlLedgerService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		dataSource = app.get(DataSource);
		jwt = app.get(JwtService);
		ledger = app.get(GlLedgerService);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => request(app.getHttpServer());

	async function registerAndVerify(companyName: string, email: string, password = "secret-pass-1") {
		await http()
			.post("/auth/register")
			.send({
				firstName: "Ada",
				lastName: "Lovelace",
				companyName,
				country: "NG",
				currency: "NGN",
				email,
				password,
			})
			.expect(200);
		const user = await dataSource.getRepository(User).findOneByOrFail({ email });
		const token = await jwt.signAsync({ sub: user.id, purpose: "verify" });
		await http().post("/auth/verify-email").send({ token }).expect(200);
		return user;
	}

	async function login(email: string, password = "secret-pass-1") {
		const res = await http().post("/auth/login").send({ email, password }).expect(200);
		return res.body as { accessToken: string; refreshToken: string };
	}

	// A seeded account's id. Ledger rows link to real accounts.
	const account = async (companyId: string, name: string): Promise<string> =>
		(
			await dataSource.query(`SELECT id FROM accounts WHERE "companyId" = $1 AND name = $2`, [
				companyId,
				name,
			])
		)[0].id;

	const cashToSales = async (companyId: string, credit = 100) => [
		{ accountId: await account(companyId, "Cash"), debit: new Decimal(100), credit: new Decimal(0) },
		{ accountId: await account(companyId, "Sales"), debit: new Decimal(0), credit: new Decimal(credit) },
	];

	const voucher = async (companyId: string, voucherType = "JE") =>
		ledger.post({
			companyId,
			voucherType,
			postingDate: today(),
			currency: "NGN",
			lines: await cashToSales(companyId),
		});

	// A voucher's rows with account names, for comparing.
	const glRows = (companyId: string, voucherNo: string) =>
		dataSource.query(
			`SELECT "isReversal", a.name AS account, "debit"::text AS debit, "credit"::text AS credit FROM gl_entries g
			 JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND "voucherNo" = $2 ORDER BY "isReversal", a.name`,
			[companyId, voucherNo],
		);

	it("1. register creates the company and an unverified admin", async () => {
		const name = `Acme ${uniq()}`;
		const email = `admin-${uniq()}@acme.test`;
		await http()
			.post("/auth/register")
			.send({
				firstName: "Ada",
				lastName: "Lovelace",
				companyName: name,
				country: "NG",
				currency: "NGN",
				email,
				password: "secret-pass-1",
			})
			.expect(200);
		const user = await dataSource.getRepository(User).findOneByOrFail({ email });
		const systemManager = await dataSource.query(
			`SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur."roleId" WHERE ur."userId" = $1`,
			[user.id],
		);
		expect(systemManager).toEqual([{ name: "System Manager" }]);
		expect(user.emailVerifiedAt).toBeNull();
	});

	it("2. login is refused until the email is verified", async () => {
		const email = `unverified-${uniq()}@acme.test`;
		await http()
			.post("/auth/register")
			.send({
				firstName: "Ada",
				lastName: "Lovelace",
				companyName: `C ${uniq()}`,
				country: "NG",
				currency: "NGN",
				email,
				password: "secret-pass-1",
			})
			.expect(200);
		await http().post("/auth/login").send({ email, password: "secret-pass-1" }).expect(403);
	});

	it("3. login after verification returns tokens; wrong password is 401", async () => {
		const email = `verified-${uniq()}@acme.test`;
		await registerAndVerify(`C ${uniq()}`, email);
		const tokens = await login(email);
		expect(tokens.accessToken).toBeTruthy();
		expect(tokens.refreshToken).toBeTruthy();
		await http().post("/auth/login").send({ email, password: "wrong-password" }).expect(401);
	});

	it("4. refresh rotates the token and rejects the old one", async () => {
		const email = `refresh-${uniq()}@acme.test`;
		await registerAndVerify(`C ${uniq()}`, email);
		const first = await login(email);
		const second = await http().post("/auth/refresh").send({ token: first.refreshToken }).expect(200);
		expect(second.body.refreshToken).not.toBe(first.refreshToken);
		await http().post("/auth/refresh").send({ token: first.refreshToken }).expect(401);
	});

	it("5. naming series is sequential per company under concurrent posting", async () => {
		const userA = await registerAndVerify(`A ${uniq()}`, `a-${uniq()}@acme.test`);
		const userB = await registerAndVerify(`B ${uniq()}`, `b-${uniq()}@acme.test`);
		const year = new Date().getUTCFullYear();

		const [a, b] = await Promise.all([
			Promise.all([voucher(userA.companyId), voucher(userA.companyId), voucher(userA.companyId)]),
			Promise.all([voucher(userB.companyId), voucher(userB.companyId), voucher(userB.companyId)]),
		]);
		expect(a.sort()).toEqual([1, 2, 3].map((n) => `JE-${year}-${String(n).padStart(5, "0")}`));
		expect(b.sort()).toEqual([1, 2, 3].map((n) => `JE-${year}-${String(n).padStart(5, "0")}`));
	});

	it("6. balanced voucher posts with the exact amounts", async () => {
		const user = await registerAndVerify(`P ${uniq()}`, `p-${uniq()}@acme.test`);
		const voucherNo = await voucher(user.companyId);
		expect(await glRows(user.companyId, voucherNo)).toEqual([
			{ isReversal: false, account: "Cash", debit: "100.0000", credit: "0.0000" },
			{ isReversal: false, account: "Sales", debit: "0.0000", credit: "100.0000" },
		]);
	});

	it("7. unbalanced voucher is rejected and writes nothing", async () => {
		const user = await registerAndVerify(`U ${uniq()}`, `u-${uniq()}@acme.test`);
		await expect(
			ledger.post({
				companyId: user.companyId,
				voucherType: "JE",
				postingDate: today(),
				currency: "NGN",
				lines: await cashToSales(user.companyId, 90),
			}),
		).rejects.toThrow("does not balance");
		const count = await dataSource.query(`SELECT count(*)::int AS n FROM gl_entries WHERE "companyId" = $1`, [
			user.companyId,
		]);
		expect(count[0].n).toBe(0);
	});

	it("8. cancel posts reversing rows and leaves originals unchanged", async () => {
		const user = await registerAndVerify(`R ${uniq()}`, `r-${uniq()}@acme.test`);
		const voucherNo = await voucher(user.companyId);
		await ledger.reverse(user.companyId, voucherNo);
		const rows: { isReversal: boolean; account: string; debit: string; credit: string }[] = await glRows(
			user.companyId,
			voucherNo,
		);
		expect(rows).toHaveLength(4);
		expect(rows.filter((r) => !r.isReversal)).toEqual([
			{ isReversal: false, account: "Cash", debit: "100.0000", credit: "0.0000" },
			{ isReversal: false, account: "Sales", debit: "0.0000", credit: "100.0000" },
		]);
		await expect(ledger.reverse(user.companyId, voucherNo)).rejects.toThrow("already cancelled");
	});

	it("9. the ledger is append-only, even for the app role", async () => {
		const user = await registerAndVerify(`L ${uniq()}`, `l-${uniq()}@acme.test`);
		await voucher(user.companyId);
		await expect(
			dataSource.query(`UPDATE gl_entries SET debit = 1 WHERE "companyId" = $1`, [user.companyId]),
		).rejects.toThrow("append-only");
		await expect(
			dataSource.query(`DELETE FROM gl_entries WHERE "companyId" = $1`, [user.companyId]),
		).rejects.toThrow("append-only");
	});

	it("10. company isolation: a token only sees its own company", async () => {
		const a = await registerAndVerify(`IA ${uniq()}`, `ia-${uniq()}@acme.test`);
		const b = await registerAndVerify(`IB ${uniq()}`, `ib-${uniq()}@acme.test`);
		const tokens = await login(a.email);
		const res = await http().get("/company").set("Authorization", `Bearer ${tokens.accessToken}`).expect(200);
		expect(res.body.id).toBe(a.companyId);
		expect(res.body.id).not.toBe(b.companyId);
		await http().get("/company").expect(401);
	});
});
