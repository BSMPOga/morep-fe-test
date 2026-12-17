import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { allocate, type OutstandingVoucher } from "../src/shared";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Accounts: journal entries with parties and references, payment entries, reconciliation, period closing and the
// financial reports. Scenario numbers match docs/modules/accounts.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const YEAR = Number(today().slice(0, 4));

describe("accounts (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let dataSource: DataSource;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
		dataSource = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();
	const n = (value: unknown) => Number(value);

	const master = async (token: string, doctype: string, body: object) =>
		(await http().post(`/masters/${doctype}`).set(auth(token)).send(body).expect(200)).body as {
			id: string;
			name: string;
		};

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		from: (source: string, name: string) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send({}),
	});

	async function submitted(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return (await docs.submit(name).expect(200)).body as { id: string; name: string };
	}
	// A draft saved with the body, and the refusal its save or submit gets.
	async function refused(token: string, doctype: string, body: object, at: "save" | "submit" = "save") {
		const docs = doc(token, doctype);
		const name = await docs.create();
		if (at === "save") return (await docs.save(name, body).expect(400)).body.message as string;
		await docs.save(name, body).expect(200);
		return (await docs.submit(name).expect(400)).body.message as string;
	}

	// A company with a customer, a supplier, a service item and its accounts by name; last year's fiscal year too.
	async function setup() {
		const admin = await api.admin();
		const token = admin.token;
		await master(token, "Fiscal Year", {
			year: String(YEAR - 1),
			startDate: `${YEAR - 1}-01-01`,
			endDate: `${YEAR - 1}-12-31`,
		});
		const [account, group, uom] = await Promise.all([
			api.ids(token, "Account"),
			api.ids(token, "Item Group"),
			api.ids(token, "UOM"),
		]);
		const customer = await master(token, "Customer", { customerName: `Customer ${uniq()}` });
		const supplier = await master(token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		const service = await master(token, "Item", {
			itemCode: `SVC-${uniq()}`,
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			isStockItem: false,
		});
		return { admin, token, account, customer, supplier, service };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const sale = (ctx: Ctx, amount: string, date = today(), extra: object = {}) =>
		submitted(ctx.token, "Sales Invoice", {
			customerId: ctx.customer.id,
			postingDate: date,
			dueDate: date,
			items: [{ itemId: ctx.service.id, qty: "1", rate: amount }],
			...extra,
		});
	const purchase = (ctx: Ctx, amount: string) =>
		submitted(ctx.token, "Purchase Invoice", {
			supplierId: ctx.supplier.id,
			postingDate: today(),
			items: [{ itemId: ctx.service.id, qty: "1", rate: amount }],
		});
	const receipt = (ctx: Ctx, amount: string, references: object[] = [], extra: object = {}) => ({
		paymentType: "Receive",
		postingDate: today(),
		partyType: "Customer",
		partyId: ctx.customer.id,
		paidAmount: amount,
		references,
		...extra,
	});
	const against = (doctype: string, invoice: { id: string }, amount: string) => ({
		referenceType: doctype,
		referenceId: invoice.id,
		allocatedAmount: amount,
	});
	const invoiceOf = async (ctx: Ctx, doctype: string, name: string) =>
		(await doc(ctx.token, doctype).get(name).expect(200)).body.payload as Record<string, string>;
	const gl = (ctx: Ctx, voucherNo: string) =>
		dataSource.query(
			`SELECT a.name AS account, g.debit::float AS debit, g.credit::float AS credit, g."againstVoucherNo"
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 AND NOT g."isReversal" ORDER BY a.name`,
			[ctx.admin.companyId, voucherNo],
		);
	const outstanding = async (ctx: Ctx, partyType = "Customer", partyId = ctx.customer.id) =>
		(
			await http()
				.get(`/accounts/outstanding?partyType=${partyType}&partyId=${partyId}`)
				.set(auth(ctx.token))
				.expect(200)
		).body as OutstandingVoucher[];
	const journal = (ctx: Ctx, lines: object[], extra: object = {}) => ({
		postingDate: today(),
		lines,
		...extra,
	});
	const report = async (ctx: Ctx, path: string, query: Record<string, string> = {}) =>
		(
			await http()
				.get(`/accounts/${path}?${new URLSearchParams(query)}`)
				.set(auth(ctx.token))
				.expect(200)
		).body;

	it("1. journal entry rules: parties on party accounts only, balance, bank references, opening entries", async () => {
		const ctx = await setup();
		const { account } = ctx;
		const customer = { partyType: "Customer", partyId: ctx.customer.id };
		expect(
			await refused(
				ctx.token,
				"Journal Entry",
				journal(ctx, [
					{ accountId: account("Debtors"), debit: "10" },
					{ accountId: account("Sales"), credit: "10" },
				]),
			),
		).toMatch(/Party Type and Party is required for Receivable \/ Payable account Debtors/);
		expect(
			await refused(
				ctx.token,
				"Journal Entry",
				journal(ctx, [
					{ accountId: account("Cash"), debit: "10" },
					{ accountId: account("Sales"), credit: "10", ...customer },
				]),
			),
		).toMatch(/only applicable against Receivable \/ Payable account/);
		expect(
			await refused(
				ctx.token,
				"Journal Entry",
				journal(ctx, [
					{ accountId: account("Cash"), debit: "10" },
					{ accountId: account("Sales"), credit: "9" },
				]),
			),
		).toMatch(/Total Debit must be equal to Total Credit. The difference is 1.00/);
		expect(
			await refused(
				ctx.token,
				"Journal Entry",
				journal(
					ctx,
					[
						{ accountId: account("Cash"), debit: "10" },
						{ accountId: account("Sales"), credit: "10" },
					],
					{ voucherType: "Bank Entry" },
				),
			),
		).toMatch(/Reference No & Reference Date is required for Bank Entry/);
		expect(
			await refused(
				ctx.token,
				"Journal Entry",
				journal(
					ctx,
					[
						{ accountId: account("Cash"), debit: "10" },
						{ accountId: account("Sales"), credit: "10" },
					],
					{ voucherType: "Opening Entry" },
				),
			),
		).toMatch(/Profit and Loss type account Sales not allowed in Opening Entry/);

		// A customer's opening balance: owed against the journal entry itself.
		const opening = await submitted(
			ctx.token,
			"Journal Entry",
			journal(
				ctx,
				[
					{ accountId: account("Debtors"), debit: "500", ...customer },
					{ accountId: account("Temporary Opening"), credit: "500" },
				],
				{ voucherType: "Opening Entry" },
			),
		);
		expect((await outstanding(ctx)).map((row) => [row.voucherNo, n(row.outstanding)])).toEqual([
			[opening.name, 500],
		]);
	});

	it("2. a payment against an invoice settles it, never beyond; the invoice cannot be cancelled under a payment", async () => {
		const ctx = await setup();
		const invoice = await sale(ctx, "1000");
		const first = await submitted(
			ctx.token,
			"Payment Entry",
			receipt(ctx, "600", [against("Sales Invoice", invoice, "600")]),
		);
		expect(await gl(ctx, first.name)).toEqual([
			{ account: "Cash", debit: 600, credit: 0, againstVoucherNo: null },
			{ account: "Debtors", debit: 0, credit: 600, againstVoucherNo: invoice.name },
		]);
		let body = await invoiceOf(ctx, "Sales Invoice", invoice.name);
		expect([n(body.outstandingAmount), body.status]).toEqual([400, "Unpaid"]);

		const second = await submitted(
			ctx.token,
			"Payment Entry",
			receipt(ctx, "400", [against("Sales Invoice", invoice, "400")]),
		);
		body = await invoiceOf(ctx, "Sales Invoice", invoice.name);
		expect([n(body.outstandingAmount), body.status]).toEqual([0, "Paid"]);
		expect(
			await refused(ctx.token, "Payment Entry", receipt(ctx, "1", [against("Sales Invoice", invoice, "1")])),
		).toMatch(/has already been fully paid/);

		const cancel = await doc(ctx.token, "Sales Invoice").cancel(invoice.name).expect(400);
		expect(cancel.body.message).toMatch(/Payment Entry .* is allocated against it/);
		await doc(ctx.token, "Payment Entry").cancel(second.name).expect(200);
		body = await invoiceOf(ctx, "Sales Invoice", invoice.name);
		expect(n(body.outstandingAmount)).toBe(400);
	});

	it("3. deductions, advances, supplier payments and a supplier on hold", async () => {
		const ctx = await setup();
		const invoice = await sale(ctx, "1000");
		const discounted = await submitted(
			ctx.token,
			"Payment Entry",
			receipt(ctx, "980", [against("Sales Invoice", invoice, "1000")], {
				deductions: [{ accountId: ctx.account("Write Off"), amount: "20" }],
			}),
		);
		expect(await gl(ctx, discounted.name)).toEqual([
			{ account: "Cash", debit: 980, credit: 0, againstVoucherNo: null },
			{ account: "Debtors", debit: 0, credit: 1000, againstVoucherNo: invoice.name },
			{ account: "Write Off", debit: 20, credit: 0, againstVoucherNo: null },
		]);
		expect((await invoiceOf(ctx, "Sales Invoice", invoice.name)).status).toBe("Paid");

		const advance = await submitted(ctx.token, "Payment Entry", receipt(ctx, "300"));
		expect(n((await invoiceOf(ctx, "Payment Entry", advance.name)).unallocatedAmount)).toBe(300);
		expect((await outstanding(ctx)).map((row) => [row.voucherNo, n(row.outstanding)])).toEqual([
			[advance.name, -300],
		]);

		const bill = await purchase(ctx, "250");
		await submitted(ctx.token, "Payment Entry", {
			paymentType: "Pay",
			postingDate: today(),
			partyType: "Supplier",
			partyId: ctx.supplier.id,
			paidAmount: "250",
			references: [against("Purchase Invoice", bill, "250")],
		});
		expect((await invoiceOf(ctx, "Purchase Invoice", bill.name)).status).toBe("Paid");

		const held = await master(ctx.token, "Supplier", {
			supplierName: `Held ${uniq()}`,
			onHold: true,
			holdType: "Payments",
		});
		expect(
			await refused(ctx.token, "Payment Entry", {
				paymentType: "Pay",
				postingDate: today(),
				partyType: "Supplier",
				partyId: held.id,
				paidAmount: "10",
			}),
		).toMatch(/is on hold/);
	});

	it("4. a payment made from an invoice, a refund of a credit note, and an internal transfer", async () => {
		const ctx = await setup();
		const invoice = await sale(ctx, "700");
		const made = (await doc(ctx.token, "Payment Entry").from("Sales Invoice", invoice.name).expect(200)).body;
		expect(made.payload).toMatchObject({
			paymentType: "Receive",
			partyType: "Customer",
			partyId: ctx.customer.id,
			paidToId: ctx.account("Cash"),
			paidAmount: "700",
			references: [{ referenceType: "Sales Invoice", referenceId: invoice.id, allocatedAmount: "700" }],
		});
		await doc(ctx.token, "Payment Entry").submit(made.name).expect(200);
		expect((await invoiceOf(ctx, "Sales Invoice", invoice.name)).status).toBe("Paid");

		const credit = await sale(ctx, "100", today(), {
			isReturn: true,
			items: [{ itemId: ctx.service.id, qty: "-1", rate: "100" }],
		});
		expect(n((await invoiceOf(ctx, "Sales Invoice", credit.name)).outstandingAmount)).toBe(-100);
		expect(
			await refused(ctx.token, "Payment Entry", receipt(ctx, "50", [against("Sales Invoice", credit, "50")])),
		).toBe("Cannot receive from customer against negative outstanding");
		const refund = (await doc(ctx.token, "Payment Entry").from("Sales Invoice", credit.name).expect(200))
			.body;
		expect(refund.payload).toMatchObject({ paymentType: "Pay", paidAmount: "100" });
		await doc(ctx.token, "Payment Entry").submit(refund.name).expect(200);
		expect(n((await invoiceOf(ctx, "Sales Invoice", credit.name)).outstandingAmount)).toBe(0);

		const bank = await master(ctx.token, "Account", {
			accountName: `First Bank ${uniq()}`,
			parentAccountId: ctx.account("Bank Accounts"),
			accountType: "Bank",
		});
		const transfer = {
			paymentType: "Internal Transfer",
			postingDate: today(),
			paidFromId: ctx.account("Cash"),
			paidToId: bank.id,
			paidAmount: "50",
		};
		expect(await refused(ctx.token, "Payment Entry", transfer, "submit")).toBe(
			"Reference No and Reference Date is mandatory for Bank transaction",
		);
		const moved = await submitted(ctx.token, "Payment Entry", {
			...transfer,
			referenceNo: "TRF-1",
			referenceDate: today(),
		});
		expect(await gl(ctx, moved.name)).toEqual([
			{ account: "Cash", debit: 0, credit: 50, againstVoucherNo: null },
			{ account: bank.name, debit: 50, credit: 0, againstVoucherNo: null },
		]);
	});

	it("5. a journal entry against an invoice settles it; over-allocating or the wrong side is refused", async () => {
		const ctx = await setup();
		const { account } = ctx;
		const party = { partyType: "Customer", partyId: ctx.customer.id };
		const invoice = await sale(ctx, "50");
		await submitted(
			ctx.token,
			"Journal Entry",
			journal(
				ctx,
				[
					{
						accountId: account("Debtors"),
						credit: "50",
						...party,
						referenceType: "Sales Invoice",
						referenceId: invoice.id,
					},
					{ accountId: account("Write Off"), debit: "50" },
				],
				{ voucherType: "Write Off Entry" },
			),
		);
		expect((await invoiceOf(ctx, "Sales Invoice", invoice.name)).status).toBe("Paid");

		const other = await sale(ctx, "50");
		const reference = { ...party, referenceType: "Sales Invoice", referenceId: other.id };
		expect(
			await refused(
				ctx.token,
				"Journal Entry",
				journal(ctx, [
					{ accountId: account("Debtors"), credit: "60", ...reference },
					{ accountId: account("Write Off"), debit: "60" },
				]),
			),
		).toBe("Row #1: Allocated Amount cannot be greater than outstanding amount.");
		expect(
			await refused(
				ctx.token,
				"Journal Entry",
				journal(ctx, [
					{ accountId: account("Debtors"), debit: "10", ...reference },
					{ accountId: account("Sales"), credit: "10" },
				]),
			),
		).toBe("Row #1: For Sales Invoice, you can select reference document only if account gets credited");
	});

	it("6. reconciliation allocates an advance to the oldest invoices, without GL, and cancels cleanly", async () => {
		const ctx = await setup();
		const first = await sale(ctx, "200", daysAgo(2));
		const second = await sale(ctx, "150", daysAgo(1));
		const advance = await submitted(ctx.token, "Payment Entry", receipt(ctx, "300"));

		const open = await outstanding(ctx);
		expect(open.map((row) => [row.voucherNo, n(row.outstanding)])).toEqual([
			[first.name, 200],
			[second.name, 150],
			[advance.name, -300],
		]);
		const allocations = allocate(open);
		expect(allocations.map((row) => [row.invoiceId, n(row.allocatedAmount)])).toEqual([
			[first.id, 200],
			[second.id, 100],
		]);
		const reconciliation = await submitted(ctx.token, "Payment Reconciliation", {
			partyType: "Customer",
			partyId: ctx.customer.id,
			postingDate: today(),
			allocations,
		});
		expect(await gl(ctx, reconciliation.name)).toEqual([]);
		expect(n((await invoiceOf(ctx, "Sales Invoice", first.name)).outstandingAmount)).toBe(0);
		expect(n((await invoiceOf(ctx, "Sales Invoice", second.name)).outstandingAmount)).toBe(50);
		expect((await outstanding(ctx)).map((row) => [row.voucherNo, n(row.outstanding)])).toEqual([
			[second.name, 50],
		]);
		// Allocating again beyond what is left is refused.
		expect(
			await refused(ctx.token, "Payment Reconciliation", {
				partyType: "Customer",
				partyId: ctx.customer.id,
				postingDate: today(),
				allocations: [{ ...allocations[1], allocatedAmount: "60" }],
			}),
		).toMatch(/has nothing paid ahead to allocate/);

		const cancel = await doc(ctx.token, "Payment Entry").cancel(advance.name).expect(400);
		expect(cancel.body.message).toMatch(/Payment Reconciliation .* is allocated against it/);
		await doc(ctx.token, "Payment Reconciliation").cancel(reconciliation.name).expect(200);
		expect((await outstanding(ctx)).map((row) => n(row.outstanding))).toEqual([200, 150, -300]);
		expect(n((await invoiceOf(ctx, "Sales Invoice", first.name)).outstandingAmount)).toBe(200);
	});

	it("7. period closing moves the year's profit into equity and closes the books until cancelled", async () => {
		const ctx = await setup();
		const { account } = ctx;
		const years = await api.ids(ctx.token, "Fiscal Year");
		// Last year has an entry, so it must be closed before this year.
		await submitted(
			ctx.token,
			"Journal Entry",
			journal(
				ctx,
				[
					{ accountId: account("Cash"), debit: "10" },
					{ accountId: account("Capital Stock"), credit: "10" },
				],
				{ postingDate: `${YEAR - 1}-06-01` },
			),
		);
		await sale(ctx, "1000");
		await submitted(
			ctx.token,
			"Journal Entry",
			journal(ctx, [
				{ accountId: account("Administrative Expenses"), debit: "400" },
				{ accountId: account("Cash"), credit: "400" },
			]),
		);
		const closing = (year: number) => ({
			fiscalYearId: years(String(year)),
			closingAccountHeadId: account("Retained Earnings"),
		});
		expect(await refused(ctx.token, "Period Closing Voucher", closing(YEAR), "submit")).toBe(
			"Previous Year is not closed, please close it first",
		);
		expect(
			await refused(ctx.token, "Period Closing Voucher", {
				...closing(YEAR),
				closingAccountHeadId: account("Cash"),
			}),
		).toBe("Closing Account Cash must be of type Liability / Equity");
		await submitted(ctx.token, "Period Closing Voucher", closing(YEAR - 1));
		const closed = await submitted(ctx.token, "Period Closing Voucher", closing(YEAR));
		expect(await gl(ctx, closed.name)).toEqual([
			{ account: "Administrative Expenses", debit: 0, credit: 400, againstVoucherNo: null },
			{ account: "Retained Earnings", debit: 0, credit: 600, againstVoucherNo: null },
			{ account: "Sales", debit: 1000, credit: 0, againstVoucherNo: null },
		]);
		const sheet = await report(ctx, "balance-sheet", { fromDate: `${YEAR}-01-01`, toDate: `${YEAR}-12-31` });
		expect(n(sheet.provisionalProfit.p0)).toBe(0);
		expect(
			sheet.equity.find((row: { account: string }) => row.account === "Retained Earnings").values.p0,
		).toBe("600.00");

		const entry = journal(ctx, [
			{ accountId: account("Cash"), debit: "5" },
			{ accountId: account("Sales"), credit: "5" },
		]);
		expect(await refused(ctx.token, "Journal Entry", entry, "submit")).toMatch(
			new RegExp(`Books have been closed till the period ending on ${YEAR}-12-31`),
		);
		await doc(ctx.token, "Period Closing Voucher").cancel(closed.name).expect(200);
		await submitted(ctx.token, "Journal Entry", entry);
	});

	it("8. reports: general ledger, trial balance, profit and loss, balance sheet and ageing", async () => {
		const ctx = await setup();
		const { account } = ctx;
		const old = await sale(ctx, "1000", daysAgo(45));
		const recent = await sale(ctx, "500");
		await submitted(
			ctx.token,
			"Payment Entry",
			receipt(ctx, "300", [against("Sales Invoice", recent, "300")]),
		);
		await purchase(ctx, "250");
		await submitted(
			ctx.token,
			"Journal Entry",
			journal(ctx, [
				{ accountId: account("Administrative Expenses"), debit: "400" },
				{ accountId: account("Cash"), credit: "400" },
			]),
		);
		const mistake = await submitted(
			ctx.token,
			"Journal Entry",
			journal(ctx, [
				{ accountId: account("Cash"), debit: "77" },
				{ accountId: account("Sales"), credit: "77" },
			]),
		);
		await doc(ctx.token, "Journal Entry").cancel(mistake.name).expect(200);

		const ledger = await report(ctx, "general-ledger", {
			fromDate: daysAgo(10),
			toDate: today(),
			accountId: account("Debtors"),
		});
		expect(n(ledger.opening.balance)).toBe(1000);
		expect(
			ledger.rows.map((row: { debit: string; credit: string; balance: string }) => n(row.balance)),
		).toEqual([1500, 1200]);
		expect(n(ledger.closing.balance)).toBe(1200);
		expect((await report(ctx, "general-ledger", { voucherNo: mistake.name })).rows).toEqual([]);
		expect(
			(await report(ctx, "general-ledger", { voucherNo: mistake.name, showCancelled: "true" })).rows,
		).toHaveLength(4);

		const years = await api.ids(ctx.token, "Fiscal Year");
		const trial = await report(ctx, "trial-balance", { fiscalYearId: years(today().slice(0, 4)) });
		expect(trial.totals.debit).toBe(trial.totals.credit);
		const receivable = trial.rows.find((row: { account: string }) => row.account === "Accounts Receivable");
		const debtors = trial.rows.find((row: { account: string }) => row.account === "Debtors");
		expect(receivable.values).toEqual(debtors.values);
		expect(debtors.indent).toBe(receivable.indent + 1);

		const pnl = await report(ctx, "profit-and-loss", { fromDate: daysAgo(60), toDate: today() });
		expect([n(pnl.totalIncome.total), n(pnl.totalExpense.total), n(pnl.netProfit.total)]).toEqual([
			1500, 650, 850,
		]);
		const monthly = await report(ctx, "profit-and-loss", {
			fromDate: daysAgo(60),
			toDate: today(),
			periodicity: "Monthly",
		});
		expect(monthly.periods.length).toBeGreaterThan(1);
		const byPeriod = monthly.periods.reduce(
			(sum: number, period: { key: string }) => sum + n(monthly.netProfit[period.key]),
			0,
		);
		expect(byPeriod).toBeCloseTo(850, 2);

		const sheet = await report(ctx, "balance-sheet", { fromDate: daysAgo(60), toDate: today() });
		expect(n(sheet.provisionalProfit.p0)).toBe(850);
		expect(sheet.totalAssets.p0).toBe(sheet.totalLiabilitiesAndEquity.p0);

		const ageing = await report(ctx, "receivable");
		const rows = ageing.rows.map((row: Record<string, string>) => [
			row.voucherNo,
			n(row.outstanding),
			n(row.range1),
			n(row.range2),
		]);
		expect(rows).toEqual([
			[old.name, 1000, 0, 1000],
			[recent.name, 200, 200, 0],
		]);
		const [{ balance }] = await dataSource.query(
			`SELECT SUM(g.debit - g.credit)::float AS balance FROM gl_entries g WHERE g."companyId" = $1 AND g."accountId" = $2`,
			[ctx.admin.companyId, account("Debtors")],
		);
		expect(n(ageing.totals.outstanding)).toBe(balance);
		const parties = await report(ctx, "receivable", { groupBy: "party" });
		expect(parties.rows.map((row: Record<string, string>) => [row.party, n(row.outstanding)])).toEqual([
			[ctx.customer.name, 1200],
		]);
		const payable = await report(ctx, "payable");
		expect(payable.rows.map((row: Record<string, string>) => n(row.outstanding))).toEqual([250]);
	});

	it("9. a foreign-currency invoice is outstanding, and paid, in the company currency", async () => {
		const ctx = await setup();
		const invoice = await sale(ctx, "100", today(), { currency: "USD", conversionRate: "1500" });
		expect(n((await invoiceOf(ctx, "Sales Invoice", invoice.name)).outstandingAmount)).toBe(150000);
		await submitted(
			ctx.token,
			"Payment Entry",
			receipt(ctx, "150000", [against("Sales Invoice", invoice, "150000")]),
		);
		expect((await invoiceOf(ctx, "Sales Invoice", invoice.name)).status).toBe("Paid");
	});

	it("10. an Accounts User takes payments; a Stock User cannot read the reports", async () => {
		const ctx = await setup();
		const invoice = await sale(ctx, "100");
		const clerk = (await api.invite(ctx.token, [ctx.admin.roleId("Accounts User")])).token;
		await submitted(clerk, "Payment Entry", receipt(ctx, "100", [against("Sales Invoice", invoice, "100")]));
		const keeper = (await api.invite(ctx.token, [ctx.admin.roleId("Stock User")])).token;
		await http().get("/accounts/receivable").set(auth(keeper)).expect(403);
	});

	it("11. isolation: company B cannot see A's vouchers, allocate against A's invoices, or see A in its reports", async () => {
		const a = await setup();
		const b = await setup();
		const invoice = await sale(a, "100");
		const payment = await submitted(
			a.token,
			"Payment Entry",
			receipt(a, "40", [against("Sales Invoice", invoice, "40")]),
		);
		const entry = await submitted(
			a.token,
			"Journal Entry",
			journal(a, [
				{ accountId: a.account("Cash"), debit: "5" },
				{ accountId: a.account("Sales"), credit: "5" },
			]),
		);
		await doc(b.token, "Payment Entry").get(payment.name).expect(404);
		await doc(b.token, "Journal Entry").get(entry.name).expect(404);
		expect(
			await refused(b.token, "Payment Entry", receipt(b, "10", [against("Sales Invoice", invoice, "10")])),
		).toMatch(/Sales Invoice does not exist/);
		expect((await report(b, "receivable")).rows).toEqual([]);
		expect((await report(b, "general-ledger")).rows).toEqual([]);
		expect(await outstanding(b, "Customer", a.customer.id)).toEqual([]);
	});
});
