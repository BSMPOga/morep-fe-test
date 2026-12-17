import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Bank reconciliation: bank accounts, bank transactions matched with payments and journals, clearance dates, the
// statement import, Bank Clearance and the Bank Reconciliation Statement. Scenario numbers match
// docs/modules/bank-reconciliation.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

describe("bank reconciliation (e2e)", () => {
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

	const http = () => api.http();
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- response bodies are read loosely in tests
	type Body = Record<string, any>;

	const master = async (token: string, doctype: string, body: object) =>
		(await http().post(`/masters/${doctype}`).set(auth(token)).send(body).expect(200)).body as Body;

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		action: (name: string, action: string, body: object = {}) =>
			http().post(`/documents/${doctype}/${name}/${action}`).set(auth(token)).send(body),
		from: (source: string, name: string, body: object = {}) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send(body),
	});

	async function submitted(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		const saved = await docs.save(name, body);
		if (saved.status !== 200) throw new Error(`${doctype} save: ${saved.body.message}`);
		const done = await docs.submit(name);
		if (done.status !== 200) throw new Error(`${doctype} submit: ${done.body.message}`);
		return done.body as Body;
	}

	const refused = async (request: PromiseLike<{ status: number; body: { message: string } }>) => {
		const res = await request;
		expect(res.status).toBe(400);
		return res.body.message;
	};

	async function setup() {
		const admin = await api.admin();
		const token = admin.token;
		const account = await api.ids(token, "Account");
		const gl = await master(token, "Account", {
			accountName: `Main Bank ${uniq()}`,
			parentAccountId: account("Bank Accounts"),
			accountType: "Bank",
		});
		const bank = await master(token, "Bank", { bankName: `First Bank ${uniq()}` });
		const bankAccount = await master(token, "Bank Account", {
			accountName: `Operating ${uniq()}`,
			bankId: bank.id,
			accountId: gl.id,
			isDefault: true,
		});
		const customer = await master(token, "Customer", { customerName: `Customer ${uniq()}` });
		const supplier = await master(token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		return { admin, token, account, gl, bank, bankAccount, customer, supplier };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	// Money received from the customer into the bank (no invoice: an advance).
	const received = (ctx: Ctx, amount: string, extra: object = {}) =>
		submitted(ctx.token, "Payment Entry", {
			paymentType: "Receive",
			postingDate: today(),
			partyType: "Customer",
			partyId: ctx.customer.id,
			paidToId: ctx.gl.id,
			paidAmount: amount,
			// Payments through a bank account need a reference (ERPNext's rule).
			referenceNo: `DEP-${uniq()}`,
			referenceDate: today(),
			...extra,
		});

	const journal = (ctx: Ctx, amount: string, deposit = true) =>
		submitted(ctx.token, "Journal Entry", {
			postingDate: today(),
			voucherType: "Bank Entry",
			chequeNo: `CHQ-${uniq()}`,
			chequeDate: today(),
			lines: [
				{ accountId: ctx.gl.id, debit: deposit ? amount : "0", credit: deposit ? "0" : amount },
				{ accountId: ctx.account("Sales"), debit: deposit ? "0" : amount, credit: deposit ? amount : "0" },
			],
		});

	const transaction = (ctx: Ctx, body: object) =>
		submitted(ctx.token, "Bank Transaction", { date: today(), bankAccountId: ctx.bankAccount.id, ...body });

	const voucher = (row: Body) => ({ paymentDocument: row.doctype, paymentEntryId: row.id });
	const clearanceOf = async (ctx: Ctx, doctype: string, name: string) =>
		(await doc(ctx.token, doctype).get(name).expect(200)).body.payload.clearanceDate as string | null;

	it("1. a bank account posts to a Bank ledger account of the company currency", async () => {
		const ctx = await setup();
		const bad = await http()
			.post("/masters/Bank Account")
			.set(auth(ctx.token))
			.send({ accountName: `Wrong ${uniq()}`, bankId: ctx.bank.id, accountId: ctx.account("Sales") })
			.expect(400);
		expect(bad.body.message).toMatch(/must be an enabled ledger account of type Bank/);
		const twice = await http()
			.post("/masters/Bank Account")
			.set(auth(ctx.token))
			.send({ accountName: `Twice ${uniq()}`, bankId: ctx.bank.id, accountId: ctx.gl.id })
			.expect(400);
		expect(twice.body.message).toMatch(/is already used by Bank Account/);
	});

	it("2. a deposit is matched with a payment and a journal, clearing both; unmatching uncleares", async () => {
		const ctx = await setup();
		const payment = await received(ctx, "600");
		const entry = await journal(ctx, "400");
		const paid = await journal(ctx, "50", false);
		const deposit = await transaction(ctx, { deposit: "1000", description: "Deposits" });
		expect(deposit.payload).toMatchObject({ status: "Unreconciled", unallocatedAmount: "1000" });
		const transactions = doc(ctx.token, "Bank Transaction");
		expect(
			await refused(transactions.action(deposit.name, "reconcile", { vouchers: [voucher(paid)] })),
		).toMatch(/does not deposit into Bank Account/);

		const matched = (
			await transactions
				.action(deposit.name, "reconcile", { vouchers: [voucher(payment), voucher(entry)] })
				.expect(200)
		).body.payload;
		expect(matched).toMatchObject({ status: "Reconciled", allocatedAmount: "1000", unallocatedAmount: "0" });
		expect(matched.payments.map((row: Body) => [row.name, row.allocatedAmount])).toEqual([
			[payment.name, "600"],
			[entry.name, "400"],
		]);
		expect(await clearanceOf(ctx, "Payment Entry", payment.name)).toBe(today());
		expect(await clearanceOf(ctx, "Journal Entry", entry.name)).toBe(today());
		expect(
			await refused(transactions.action(deposit.name, "reconcile", { vouchers: [voucher(entry)] })),
		).toMatch(/already fully reconciled/);
		expect(await refused(doc(ctx.token, "Payment Entry").cancel(payment.name))).toMatch(
			new RegExp(`reconciled with Bank Transaction ${deposit.name}`),
		);

		const unmatched = (
			await transactions.action(deposit.name, "unreconcile", { paymentEntryId: entry.id }).expect(200)
		).body.payload;
		expect(unmatched).toMatchObject({ status: "Unreconciled", unallocatedAmount: "400" });
		expect(await clearanceOf(ctx, "Journal Entry", entry.name)).toBeNull();
		await transactions.cancel(deposit.name).expect(200);
		expect(await clearanceOf(ctx, "Payment Entry", payment.name)).toBeNull();
		await doc(ctx.token, "Payment Entry").cancel(payment.name).expect(200);
	});

	it("3. a payment split over two statement lines clears on the later one", async () => {
		const ctx = await setup();
		const payment = await received(ctx, "1000");
		const first = await transaction(ctx, { date: daysAgo(1), deposit: "600", payments: [voucher(payment)] });
		expect(first.payload.status).toBe("Reconciled");
		expect(await clearanceOf(ctx, "Payment Entry", payment.name)).toBeNull();
		await transaction(ctx, { deposit: "400", payments: [voucher(payment)] });
		expect(await clearanceOf(ctx, "Payment Entry", payment.name)).toBe(today());
	});

	it("4. matches come best first: the same reference, then the same amount", async () => {
		const ctx = await setup();
		const other = await received(ctx, "250");
		const exact = await received(ctx, "300");
		const referenced = await received(ctx, "100", { referenceNo: "REF-77", referenceDate: today() });
		const line = await transaction(ctx, { deposit: "300", referenceNumber: "REF-77" });
		const matches = (
			await http().get(`/accounts/bank-transactions/${line.name}/matches`).set(auth(ctx.token)).expect(200)
		).body as Body[];
		expect(matches.map((row) => row.name)).toEqual([referenced.name, exact.name, other.name]);
	});

	it("5. a CSV statement becomes bank transactions; lines already imported are skipped", async () => {
		const ctx = await setup();
		const csv = [
			"Date,Description,Deposit,Withdrawal,Reference Number,Transaction ID",
			`${today()},"Customer, Ltd",1500,,R-1,T-1`,
			`${today()},Bank charges,,25,,T-2`,
		].join("\n");
		const first = (
			await http()
				.post("/accounts/bank-statement-import")
				.set(auth(ctx.token))
				.send({ bankAccountId: ctx.bankAccount.id, csv })
				.expect(200)
		).body;
		expect(first.imported).toHaveLength(2);
		const line = (await doc(ctx.token, "Bank Transaction").get(first.imported[0]).expect(200)).body.payload;
		expect(line).toMatchObject({ description: "Customer, Ltd", deposit: "1500", status: "Unreconciled" });
		const again = (
			await http()
				.post("/accounts/bank-statement-import")
				.set(auth(ctx.token))
				.send({ bankAccountId: ctx.bankAccount.id, csv })
				.expect(200)
		).body;
		expect(again).toEqual({ imported: [], skipped: 2 });
		const bad = await http()
			.post("/accounts/bank-statement-import")
			.set(auth(ctx.token))
			.send({ bankAccountId: ctx.bankAccount.id, csv: `Date,Deposit\n${today()},10\n01/02/2026,5` })
			.expect(400);
		expect(bad.body.message).toBe("Line 3: Date must be YYYY-MM-DD");
	});

	it("6. a payment or a journal entry made from a transaction, then matched", async () => {
		const ctx = await setup();
		const deposit = await transaction(ctx, { deposit: "800", referenceNumber: "WIRE-9" });
		const payments = doc(ctx.token, "Payment Entry");
		expect(await refused(payments.from("Bank Transaction", deposit.name))).toMatch(/Choose the customer/);
		const made = (
			await payments.from("Bank Transaction", deposit.name, { customerId: ctx.customer.id }).expect(200)
		).body;
		expect(made.payload).toMatchObject({ paymentType: "Receive", paidAmount: "800", paidToId: ctx.gl.id });
		const payment = (await payments.submit(made.name).expect(200)).body;
		await doc(ctx.token, "Bank Transaction")
			.action(deposit.name, "reconcile", { vouchers: [voucher(payment)] })
			.expect(200);

		const charge = await transaction(ctx, { withdrawal: "25" });
		const entry = (
			await doc(ctx.token, "Journal Entry")
				.from("Bank Transaction", charge.name, { accountId: ctx.account("Bank Charges") })
				.expect(200)
		).body;
		const journalEntry = (await doc(ctx.token, "Journal Entry").submit(entry.name).expect(200)).body;
		const done = (
			await doc(ctx.token, "Bank Transaction")
				.action(charge.name, "reconcile", { vouchers: [voucher(journalEntry)] })
				.expect(200)
		).body.payload;
		expect(done.status).toBe("Reconciled");
	});

	it("7. Bank Clearance sets dates by hand, and the statement shows what the bank has not cleared", async () => {
		const ctx = await setup();
		const cleared = await received(ctx, "500");
		const pending = await received(ctx, "200");
		const cheque = await journal(ctx, "80", false);
		const clearance = (
			await http()
				.get(`/accounts/bank-clearance?bankAccountId=${ctx.bankAccount.id}`)
				.set(auth(ctx.token))
				.expect(200)
		).body as Body[];
		expect(clearance.map((row) => row.name).sort()).toEqual([cleared.name, pending.name, cheque.name].sort());
		const early = await http()
			.post("/accounts/bank-clearance")
			.set(auth(ctx.token))
			.send({
				entries: [
					{ paymentDocument: "Payment Entry", paymentEntryId: cleared.id, clearanceDate: daysAgo(5) },
				],
			})
			.expect(400);
		expect(early.body.message).toMatch(/cannot be before Posting Date/);
		await http()
			.post("/accounts/bank-clearance")
			.set(auth(ctx.token))
			.send({
				entries: [{ paymentDocument: "Payment Entry", paymentEntryId: cleared.id, clearanceDate: today() }],
			})
			.expect(200);
		const statement = (
			await http()
				.get(`/accounts/bank-reconciliation-statement?bankAccountId=${ctx.bankAccount.id}`)
				.set(auth(ctx.token))
				.expect(200)
		).body;
		expect(statement).toMatchObject({
			balanceAsPerBooks: "620.00",
			outstandingDeposits: "200.00",
			outstandingPayments: "80.00",
			calculatedBankBalance: "500.00",
		});
		expect(statement.uncleared.map((row: Body) => row.name).sort()).toEqual(
			[pending.name, cheque.name].sort(),
		);
	});

	it("8. permissions and isolation", async () => {
		const a = await setup();
		const b = await setup();
		const line = await transaction(a, { deposit: "10" });
		await doc(b.token, "Bank Transaction").get(line.name).expect(404);
		await http().get(`/accounts/bank-transactions/${line.name}/matches`).set(auth(b.token)).expect(404);
		const theirs = await doc(b.token, "Bank Transaction").create();
		expect(
			await refused(
				doc(b.token, "Bank Transaction").save(theirs, {
					date: today(),
					bankAccountId: a.bankAccount.id,
					deposit: "5",
				}),
			),
		).toBe("Bank Account does not exist");
		const salesUser = (await api.invite(a.token, [a.admin.roleId("Sales User")])).token;
		await http().post("/documents/Bank Transaction").set(auth(salesUser)).expect(403);
	});
});
