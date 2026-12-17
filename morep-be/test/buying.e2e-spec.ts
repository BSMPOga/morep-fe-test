import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Buying: request for quotation, supplier quotation, purchase order (with approval) and purchase invoice (with
// debit notes). Scenario numbers match docs/modules/buying.md; scenario 1 is the shared totals engine's unit test.
const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

describe("buying (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let db: DataSource;
	let mail: MailService;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		mail = app.get(MailService);
		api = new Api(app, mail);
		db = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();

	// A company with what buying needs: a supplier, a stock item (Products, Nos) and lookups by name.
	async function setup() {
		const admin = await api.admin();
		const [account, warehouse, uom, group] = await Promise.all([
			api.ids(admin.token, "Account"),
			api.ids(admin.token, "Warehouse"),
			api.ids(admin.token, "UOM"),
			api.ids(admin.token, "Item Group"),
		]);
		const supplier = await createSupplier(admin.token, {});
		const item = await api.stockItem(admin.token);
		return { admin, token: admin.token, account, warehouse, uom, group, supplier, item };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	async function createSupplier(token: string, extra: object) {
		const body = { supplierName: `Supplier ${uniq()}`, ...extra };
		const res = await http().post("/masters/Supplier").set(auth(token)).send(body).expect(200);
		return res.body.id as string;
	}

	async function serviceItem(ctx: Ctx) {
		const body = {
			itemCode: `SVC-${uniq()}`,
			itemGroupId: ctx.group("Services"),
			stockUomId: ctx.uom("Nos"),
			isStockItem: false,
		};
		const res = await http().post("/masters/Item").set(auth(ctx.token)).send(body).expect(200);
		return res.body.id as string;
	}

	const doc = (token: string, doctype: string) => ({
		create: async () =>
			(await http().post(`/documents/${doctype}`).set(auth(token)).expect(200)).body.name as string,
		save: (name: string, body: object) =>
			http().put(`/documents/${doctype}/${name}`).set(auth(token)).send(body),
		get: (name: string) => http().get(`/documents/${doctype}/${name}`).set(auth(token)),
		submit: (name: string) => http().post(`/documents/${doctype}/${name}/submit`).set(auth(token)),
		cancel: (name: string) => http().post(`/documents/${doctype}/${name}/cancel`).set(auth(token)),
		action: (name: string, action: string) =>
			http().post(`/documents/${doctype}/${name}/${action}`).set(auth(token)),
		step: (name: string, action: string) =>
			http().post(`/documents/${doctype}/${name}/workflow`).set(auth(token)).send({ action }),
		from: (source: string, name: string, body: object = {}) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send(body),
	});

	// A saved draft of the given doctype; returns its name.
	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return name;
	}

	const orderBody = (ctx: Ctx, extra: object = {}) => ({
		supplierId: ctx.supplier,
		transactionDate: today(),
		scheduleDate: today(),
		items: [{ itemId: ctx.item.id, qty: "10", rate: "50", warehouseId: ctx.warehouse("Stores") }],
		...extra,
	});

	// An approved (submitted) order of 10 x 50 of the stock item.
	async function approvedOrder(ctx: Ctx, extra: object = {}) {
		const name = await draft(ctx.token, "Purchase Order", orderBody(ctx, extra));
		const orders = doc(ctx.token, "Purchase Order");
		await orders.step(name, "Request Approval").expect(200);
		await orders.step(name, "Approve").expect(200);
		return name;
	}

	const invoiceBody = (ctx: Ctx, items: object[], extra: object = {}) => ({
		supplierId: ctx.supplier,
		postingDate: today(),
		items,
		...extra,
	});

	// The voucher's GL rows (not reversals) with names, and a check that it balances.
	async function gl(companyId: string, voucherNo: string) {
		const rows: {
			account: string;
			debit: string;
			credit: string;
			costCenter: string | null;
			supplier: string | null;
			against: string | null;
		}[] = await db.query(
			`SELECT a.name AS account, to_char(g.debit, 'FM999999990.00') AS debit,
				 to_char(g.credit, 'FM999999990.00') AS credit, c.name AS "costCenter", s.name AS supplier,
				 g."againstVoucherNo" AS against
				 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
				 LEFT JOIN cost_centers c ON c.id = g."costCenterId" LEFT JOIN suppliers s ON s.id = g."supplierId"
				 WHERE g."companyId" = $1 AND g."voucherNo" = $2 AND NOT g."isReversal" ORDER BY a.name`,
			[companyId, voucherNo],
		);
		const [sums] = await db.query(
			`SELECT SUM(debit)::text AS debit, SUM(credit)::text AS credit FROM gl_entries
			 WHERE "companyId" = $1 AND "voucherNo" = $2 AND NOT "isReversal"`,
			[companyId, voucherNo],
		);
		expect(sums.debit).toBe(sums.credit);
		return rows;
	}

	const netOf = async (companyId: string, voucherNo: string) =>
		(
			await db.query(
				`SELECT COALESCE(SUM(debit - credit), 0)::text AS net, COUNT(*)::int AS n FROM gl_entries
				 WHERE "companyId" = $1 AND "voucherNo" = $2`,
				[companyId, voucherNo],
			)
		)[0];

	const stockBalance = async (companyId: string, itemId: string) =>
		(
			await db.query(
				`SELECT COALESCE(SUM("actualQty"), 0)::text AS qty, COALESCE(SUM("stockValueDifference"), 0)::text AS value
				 FROM stock_ledger_entries WHERE "companyId" = $1 AND "itemId" = $2`,
				[companyId, itemId],
			)
		)[0];

	it("2. a purchase order needs a Purchase Manager's approval", async () => {
		const ctx = await setup();
		const user = await api.invite(ctx.token, [ctx.admin.roleId("Purchase User")]);
		const manager = await api.invite(ctx.token, [ctx.admin.roleId("Purchase Manager")]);
		const asUser = doc(user.token, "Purchase Order");
		const asManager = doc(manager.token, "Purchase Order");

		const name = await draft(user.token, "Purchase Order", orderBody(ctx));
		const refused = await asUser.submit(name).expect(400);
		expect(refused.body.message).toContain("cannot submit this document from workflow state Draft");
		const pending = await asUser.step(name, "Request Approval").expect(200);
		expect(pending.body.workflowState.name).toBe("Pending Approval");
		await asUser.save(name, orderBody(ctx)).expect(400);
		await asUser.step(name, "Approve").expect(400);

		const rejected = await asManager.step(name, "Reject").expect(200);
		expect(rejected.body.workflowState.name).toBe("Rejected");
		await asUser.save(name, orderBody(ctx, { remarks: "Fixed" })).expect(200);
		await asUser.step(name, "Request Approval").expect(200);
		const approved = await asManager.step(name, "Approve").expect(200);
		expect(approved.body.docstatus).toBe(1);
		expect(approved.body.payload).toMatchObject({ status: "To Receive and Bill", grandTotal: "500" });

		// Cancel and amend: the amendment is a fresh draft that needs approval again.
		await asManager.cancel(name).expect(200);
		const amended = await http()
			.post(`/documents/Purchase Order/${name}/amend`)
			.set(auth(manager.token))
			.expect(200);
		expect(amended.body.payload).toMatchObject({ status: "Draft", grandTotal: "500" });
		expect(amended.body.workflowState).toMatchObject({ name: "Draft" });
		await asManager.submit(amended.body.name).expect(400);
	});

	it("3. order validations", async () => {
		const ctx = await setup();
		const orders = doc(ctx.token, "Purchase Order");
		const name = await orders.create();
		const notPurchase = await http()
			.post("/masters/Item")
			.set(auth(ctx.token))
			.send({
				itemCode: `NP-${uniq()}`,
				itemGroupId: ctx.group("Products"),
				stockUomId: ctx.uom("Nos"),
				isPurchaseItem: false,
			})
			.expect(200);
		const row = { itemId: ctx.item.id, qty: "1", rate: "1", warehouseId: ctx.warehouse("Stores") };
		const tries: [object, string][] = [
			[orderBody(ctx, { items: [{ ...row, itemId: notPurchase.body.id }] }), "not a purchase item"],
			[orderBody(ctx, { items: [{ ...row, warehouseId: null }] }), "Warehouse is required"],
			[orderBody(ctx, { scheduleDate: daysFromToday(-1) }), "Required By date"],
			[orderBody(ctx, { items: [{ ...row, qty: "0" }] }), "cannot be zero"],
			[orderBody(ctx, { items: [{ ...row, uomId: ctx.uom("Box") }] }), "is not set for item"],
		];
		for (const [body, message] of tries) {
			const res = await orders.save(name, body).expect(400);
			expect(JSON.stringify(res.body)).toContain(message);
		}
		const disabled = await createSupplier(ctx.token, { disabled: true });
		const res = await orders.save(name, orderBody(ctx, { supplierId: disabled })).expect(400);
		expect(res.body.message).toContain("is disabled");
	});

	it("4. an invoice from an order bills it, never beyond what was ordered, at the order's rate", async () => {
		const ctx = await setup();
		const order = await approvedOrder(ctx);
		const invoices = doc(ctx.token, "Purchase Invoice");
		const orders = doc(ctx.token, "Purchase Order");

		const first = await invoices.from("Purchase Order", order).expect(200);
		expect(first.body.payload.items[0]).toMatchObject({ qty: "10", rate: "50" });
		const line = first.body.payload.items[0];
		await invoices.save(first.body.name, invoiceBody(ctx, [{ ...line, qty: "4" }])).expect(200);
		await invoices.submit(first.body.name).expect(200);
		expect(await gl(ctx.admin.companyId, first.body.name)).toEqual([
			expect.objectContaining({
				account: "Creditors",
				debit: "0.00",
				credit: "200.00",
				supplier: expect.any(String),
				against: first.body.name,
			}),
			expect.objectContaining({ account: "Stock Received But Not Billed", debit: "200.00", credit: "0.00" }),
		]);
		expect((await orders.get(order).expect(200)).body.payload).toMatchObject({
			perBilled: "40",
			status: "To Receive and Bill",
		});

		const second = await invoices.from("Purchase Order", order).expect(200);
		expect(second.body.payload.items[0].qty).toBe("6");
		await invoices.save(second.body.name, invoiceBody(ctx, [{ ...line, qty: "7" }])).expect(200);
		const over = await invoices.submit(second.body.name).expect(400);
		expect(over.body.message).toContain("over the Purchase Order");
		const wrongRate = await invoices
			.save(second.body.name, invoiceBody(ctx, [{ ...line, qty: "6", rate: "55" }]))
			.expect(400);
		expect(wrongRate.body.message).toContain("Rate must be the same");
		await invoices.save(second.body.name, invoiceBody(ctx, [{ ...line, qty: "6" }])).expect(200);
		await invoices.submit(second.body.name).expect(200);
		expect((await orders.get(order).expect(200)).body.payload).toMatchObject({
			perBilled: "100",
			status: "To Receive",
		});
		await invoices.from("Purchase Order", order).expect(400);

		const cancelOrder = await orders.cancel(order).expect(400);
		expect(cancelOrder.body.message).toMatch(/Purchase Invoice ACC-PINV-\d{4}-\d{5} is submitted against it/);
		await invoices.cancel(second.body.name).expect(200);
		expect((await orders.get(order).expect(200)).body.payload.perBilled).toBe("40");
	});

	it("5. an invoice that updates stock values the receipt with its valuation taxes, and cancel undoes both ledgers", async () => {
		const ctx = await setup();
		const order = await approvedOrder(ctx);
		const invoices = doc(ctx.token, "Purchase Invoice");
		const mapped = await invoices.from("Purchase Order", order).expect(200);
		const body = invoiceBody(ctx, mapped.body.payload.items, {
			updateStock: true,
			taxes: [
				{ chargeType: "On Net Total", accountHeadId: ctx.account("VAT"), rate: "5", category: "Total" },
				{
					chargeType: "Actual",
					accountHeadId: ctx.account("Freight and Forwarding Charges"),
					taxAmount: "30",
					category: "Valuation and Total",
				},
			],
		});
		const saved = await invoices.save(mapped.body.name, body).expect(200);
		expect(saved.body.payload).toMatchObject({ grandTotal: "555", roundedTotal: "555" });
		expect(saved.body.payload.items[0]).toMatchObject({ itemTaxAmount: "30", valuationRate: "53" });
		await invoices.submit(mapped.body.name).expect(200);

		expect(await gl(ctx.admin.companyId, mapped.body.name)).toEqual([
			expect.objectContaining({ account: "Creditors", credit: "555.00" }),
			expect.objectContaining({ account: "Stock In Hand", debit: "530.00" }),
			expect.objectContaining({ account: "VAT", debit: "25.00" }),
		]);
		const [sle] = await db.query(
			`SELECT "actualQty"::text AS qty, "incomingRate"::text AS rate, "stockValueDifference"::text AS value
			 FROM stock_ledger_entries WHERE "companyId" = $1 AND "voucherNo" = $2`,
			[ctx.admin.companyId, mapped.body.name],
		);
		expect(sle).toEqual({ qty: "10.0000", rate: "53.0000", value: "530.0000" });
		const orders = doc(ctx.token, "Purchase Order");
		expect((await orders.get(order).expect(200)).body.payload).toMatchObject({
			perReceived: "100",
			perBilled: "100",
			status: "Completed",
		});

		await invoices.cancel(mapped.body.name).expect(200);
		expect(await netOf(ctx.admin.companyId, mapped.body.name)).toEqual({ net: "0.0000", n: 6 });
		expect(await stockBalance(ctx.admin.companyId, ctx.item.id)).toEqual({ qty: "0.0000", value: "0.0000" });
		expect((await orders.get(order).expect(200)).body.payload.status).toBe("To Receive and Bill");
	});

	it("6. a non-stock item posts to its expense account with the default cost center", async () => {
		const ctx = await setup();
		const service = await serviceItem(ctx);
		const invoices = doc(ctx.token, "Purchase Invoice");
		const name = await draft(
			ctx.token,
			"Purchase Invoice",
			invoiceBody(ctx, [{ itemId: service, qty: "1", rate: "250" }]),
		);
		const submitted = await invoices.submit(name).expect(200);
		expect(submitted.body.payload).toMatchObject({ status: "Unpaid", outstandingAmount: "250" });
		expect(await gl(ctx.admin.companyId, name)).toEqual([
			expect.objectContaining({ account: "Cost of Goods Sold", debit: "250.00", costCenter: "Main" }),
			expect.objectContaining({ account: "Creditors", credit: "250.00" }),
		]);
	});

	it("7. a debit note returns against its invoice, never more than was invoiced", async () => {
		const ctx = await setup();
		const invoices = doc(ctx.token, "Purchase Invoice");
		const original = await draft(
			ctx.token,
			"Purchase Invoice",
			invoiceBody(ctx, [{ itemId: ctx.item.id, qty: "5", rate: "50" }]),
		);
		await invoices.submit(original).expect(200);

		const debitNote = await invoices.from("Purchase Invoice", original).expect(200);
		expect(debitNote.body.name).toMatch(/^ACC-PINV-RET-/);
		const row = debitNote.body.payload.items[0];
		expect(row.qty).toBe("-5");
		const body = { ...debitNote.body.payload, items: [{ ...row, qty: "-2" }] };
		await invoices.save(debitNote.body.name, body).expect(200);
		const returned = await invoices.submit(debitNote.body.name).expect(200);
		expect(returned.body.payload.status).toBe("Return");
		expect(await gl(ctx.admin.companyId, debitNote.body.name)).toEqual([
			expect.objectContaining({ account: "Creditors", debit: "100.00", against: original }),
			expect.objectContaining({ account: "Stock Received But Not Billed", credit: "100.00" }),
		]);
		expect((await invoices.get(original).expect(200)).body.payload).toMatchObject({
			outstandingAmount: "150",
			status: "Unpaid",
		});

		const tooMuch = await invoices.from("Purchase Invoice", original).expect(200);
		expect(tooMuch.body.payload.items[0].qty).toBe("-3");
		await invoices
			.save(tooMuch.body.name, { ...tooMuch.body.payload, items: [{ ...row, qty: "-4" }] })
			.expect(200);
		const refused = await invoices.submit(tooMuch.body.name).expect(400);
		expect(refused.body.message).toContain("can still be returned");
		await invoices.cancel(original).expect(400);

		await invoices.cancel(debitNote.body.name).expect(200);
		expect((await invoices.get(original).expect(200)).body.payload.outstandingAmount).toBe("250");

		// Against an invoice that updated stock, the debit note issues the stock.
		const stocked = await draft(
			ctx.token,
			"Purchase Invoice",
			invoiceBody(
				ctx,
				[{ itemId: ctx.item.id, qty: "10", rate: "50", warehouseId: ctx.warehouse("Stores") }],
				{
					updateStock: true,
				},
			),
		);
		await invoices.submit(stocked).expect(200);
		const stockReturn = await invoices.from("Purchase Invoice", stocked).expect(200);
		await invoices
			.save(stockReturn.body.name, {
				...stockReturn.body.payload,
				items: [{ ...stockReturn.body.payload.items[0], qty: "-4" }],
			})
			.expect(200);
		await invoices.submit(stockReturn.body.name).expect(200);
		expect(await gl(ctx.admin.companyId, stockReturn.body.name)).toEqual([
			expect.objectContaining({ account: "Creditors", debit: "200.00" }),
			expect.objectContaining({ account: "Stock In Hand", credit: "200.00" }),
		]);
		expect(await stockBalance(ctx.admin.companyId, ctx.item.id)).toEqual({
			qty: "6.0000",
			value: "300.0000",
		});
	});

	it("8. a foreign-currency invoice posts in company currency at its exchange rate", async () => {
		const ctx = await setup();
		const service = await serviceItem(ctx);
		const supplier = await createSupplier(ctx.token, { defaultCurrency: "USD" });
		const invoices = doc(ctx.token, "Purchase Invoice");
		const name = await invoices.create();
		const body = {
			supplierId: supplier,
			postingDate: today(),
			items: [{ itemId: service, qty: "1", rate: "100" }],
		};
		const missing = await invoices.save(name, body).expect(400);
		expect(missing.body.message).toContain("Exchange rate from USD to NGN is required");
		const saved = await invoices.save(name, { ...body, conversionRate: "1500" }).expect(200);
		expect(saved.body.payload).toMatchObject({ currency: "USD", grandTotal: "100", baseNetTotal: "150000" });
		await invoices.submit(name).expect(200);
		expect(await gl(ctx.admin.companyId, name)).toEqual([
			expect.objectContaining({ account: "Cost of Goods Sold", debit: "150000.00" }),
			expect.objectContaining({ account: "Creditors", credit: "150000.00" }),
		]);
	});

	it("9. the rounded total is what the supplier is owed; the difference goes to Round Off", async () => {
		const ctx = await setup();
		const service = await serviceItem(ctx);
		const invoices = doc(ctx.token, "Purchase Invoice");
		const rounded = await draft(
			ctx.token,
			"Purchase Invoice",
			invoiceBody(ctx, [{ itemId: service, qty: "1", rate: "10.33" }]),
		);
		const saved = await invoices.submit(rounded).expect(200);
		expect(saved.body.payload).toMatchObject({
			grandTotal: "10.33",
			roundedTotal: "10",
			roundingAdjustment: "-0.33",
		});
		expect(await gl(ctx.admin.companyId, rounded)).toEqual([
			expect.objectContaining({ account: "Cost of Goods Sold", debit: "10.33" }),
			expect.objectContaining({ account: "Creditors", credit: "10.00" }),
			expect.objectContaining({ account: "Round Off", credit: "0.33" }),
		]);

		const exact = await draft(
			ctx.token,
			"Purchase Invoice",
			invoiceBody(ctx, [{ itemId: service, qty: "1", rate: "10.33" }], { disableRoundedTotal: true }),
		);
		await invoices.submit(exact).expect(200);
		expect(await gl(ctx.admin.companyId, exact)).toEqual([
			expect.objectContaining({ account: "Cost of Goods Sold", debit: "10.33" }),
			expect.objectContaining({ account: "Creditors", credit: "10.33" }),
		]);
	});

	it("10. a supplier on hold blocks orders and invoices until its release date", async () => {
		const ctx = await setup();
		const service = await serviceItem(ctx);
		const setHold = (body: object) =>
			http().put(`/masters/Supplier/${ctx.supplier}`).set(auth(ctx.token)).send(body).expect(200);
		const orders = doc(ctx.token, "Purchase Order");
		const invoices = doc(ctx.token, "Purchase Invoice");

		await setHold({ onHold: true, holdType: "All" });
		const order = await draft(ctx.token, "Purchase Order", orderBody(ctx));
		// The hold is checked when the order is submitted, which the approval does.
		await orders.step(order, "Request Approval").expect(200);
		const held = await orders.step(order, "Approve").expect(400);
		expect(held.body.message).toContain("is on hold");
		const invoice = await draft(
			ctx.token,
			"Purchase Invoice",
			invoiceBody(ctx, [{ itemId: service, qty: "1", rate: "5" }]),
		);
		await invoices.submit(invoice).expect(400);

		await setHold({ onHold: true, holdType: "Invoices" });
		await orders.step(order, "Approve").expect(200);
		await invoices.submit(invoice).expect(400);

		await setHold({ onHold: true, holdType: "Invoices", releaseDate: daysFromToday(-1) });
		await invoices.submit(invoice).expect(200);
	});

	it("11. an order on hold or closed cannot be invoiced until it is resumed or reopened", async () => {
		const ctx = await setup();
		const order = await approvedOrder(ctx);
		const orders = doc(ctx.token, "Purchase Order");
		const invoices = doc(ctx.token, "Purchase Invoice");

		expect((await orders.action(order, "hold").expect(200)).body.payload.status).toBe("On Hold");
		expect((await invoices.from("Purchase Order", order).expect(400)).body.message).toContain("on hold");
		await orders.action(order, "resume").expect(200);
		expect((await orders.action(order, "close").expect(200)).body.payload.status).toBe("Closed");
		await invoices.from("Purchase Order", order).expect(400);
		const reopened = await orders.action(order, "reopen").expect(200);
		expect(reopened.body.payload.status).toBe("To Receive and Bill");
		await invoices.from("Purchase Order", order).expect(200);
	});

	it("12. request for quotation -> supplier quotation -> purchase order", async () => {
		const ctx = await setup();
		const emailed = `quotes-${uniq()}@supplier.test`;
		const second = await createSupplier(ctx.token, { email: emailed });
		const outsider = await createSupplier(ctx.token, {});
		const rfqs = doc(ctx.token, "Request for Quotation");
		const quotations = doc(ctx.token, "Supplier Quotation");

		const rfq = await draft(ctx.token, "Request for Quotation", {
			transactionDate: today(),
			messageForSupplier: "Please quote.",
			suppliers: [{ supplierId: ctx.supplier }, { supplierId: second }],
			items: [{ itemId: ctx.item.id, qty: "20", warehouseId: ctx.warehouse("Stores") }],
		});
		await rfqs.submit(rfq).expect(200);
		const sent = mail.sent.filter((message) => message.to === emailed);
		expect(sent).toHaveLength(1);
		expect(sent[0].text).toContain("Please quote.");

		await quotations.from("Request for Quotation", rfq, { supplierId: outsider }).expect(400);
		const quotation = await quotations.from("Request for Quotation", rfq, { supplierId: second }).expect(200);
		const quoted = { ...quotation.body.payload, items: [{ ...quotation.body.payload.items[0], rate: "45" }] };
		await quotations.save(quotation.body.name, quoted).expect(200);
		const submittedQuotation = await quotations.submit(quotation.body.name).expect(200);
		const suppliers = (await rfqs.get(rfq).expect(200)).body.payload.suppliers as {
			supplierId: string;
			quoteStatus: string;
		}[];
		expect(suppliers.find((row) => row.supplierId === second)?.quoteStatus).toBe("Received");
		expect(suppliers.find((row) => row.supplierId === ctx.supplier)?.quoteStatus).toBe("Pending");
		await rfqs.cancel(rfq).expect(400);

		const order = await doc(ctx.token, "Purchase Order")
			.from("Supplier Quotation", quotation.body.name)
			.expect(200);
		expect(order.body.payload).toMatchObject({ supplierId: second, grandTotal: "900", status: "Draft" });
		expect(order.body.payload.items[0]).toMatchObject({
			qty: "20",
			rate: "45",
			supplierQuotationItemId: submittedQuotation.body.payload.items[0].id,
		});

		const expired = await draft(ctx.token, "Supplier Quotation", {
			supplierId: ctx.supplier,
			transactionDate: daysFromToday(-10),
			validTill: daysFromToday(-1),
			items: [{ itemId: ctx.item.id, qty: "1", rate: "1" }],
		});
		expect((await quotations.submit(expired).expect(200)).body.payload.status).toBe("Expired");
	});

	it("13. purchase invoices belong to Accounts; only managers approve", async () => {
		const ctx = await setup();
		const purchaseUser = await api.invite(ctx.token, [ctx.admin.roleId("Purchase User")]);
		const accountsUser = await api.invite(ctx.token, [ctx.admin.roleId("Accounts User")]);
		await http().post("/documents/Purchase Invoice").set(auth(purchaseUser.token)).expect(403);
		await http().post("/documents/Purchase Invoice").set(auth(accountsUser.token)).expect(200);
		await http().post("/documents/Purchase Order").set(auth(accountsUser.token)).expect(403);
		const order = await draft(purchaseUser.token, "Purchase Order", orderBody(ctx));
		const orders = doc(purchaseUser.token, "Purchase Order");
		await orders.step(order, "Request Approval").expect(200);
		await orders.step(order, "Approve").expect(400);
		await doc(accountsUser.token, "Purchase Order").step(order, "Approve").expect(403);
	});

	it("14. company isolation: another company's buying documents are a 404 and its masters cannot be used", async () => {
		const a = await setup();
		const b = await setup();
		const order = await approvedOrder(a);
		const invoice = await draft(
			a.token,
			"Purchase Invoice",
			invoiceBody(a, [{ itemId: a.item.id, qty: "1", rate: "1" }]),
		);
		const asB = (doctype: string) => doc(b.token, doctype);

		await asB("Purchase Order").get(order).expect(404);
		await asB("Purchase Order").save(order, orderBody(b)).expect(404);
		await asB("Purchase Order").cancel(order).expect(404);
		await asB("Purchase Order").action(order, "hold").expect(404);
		await asB("Purchase Invoice").get(invoice).expect(404);
		await asB("Purchase Invoice").submit(invoice).expect(404);
		await asB("Purchase Invoice").from("Purchase Order", order).expect(404);

		const own = await asB("Purchase Order").create();
		const theirSupplier = await asB("Purchase Order")
			.save(own, orderBody(b, { supplierId: a.supplier }))
			.expect(400);
		expect(theirSupplier.body.message).toContain("Supplier does not exist");
		await asB("Purchase Order")
			.save(
				own,
				orderBody(b, {
					items: [{ itemId: a.item.id, qty: "1", rate: "1", warehouseId: b.warehouse("Stores") }],
				}),
			)
			.expect(400);

		const tables = [
			"request_for_quotations",
			"supplier_quotations",
			"purchase_orders",
			"purchase_order_items",
			"purchase_invoices",
			"purchase_invoice_items",
			"supplier_groups",
		];
		for (const table of tables) {
			const [leak] = await db.query(
				`SELECT COUNT(*)::int AS n FROM "${table}" WHERE "companyId" = $1 AND id IN (SELECT id FROM "${table}" WHERE "companyId" = $2)`,
				[b.admin.companyId, a.admin.companyId],
			);
			expect({ table, n: leak.n }).toEqual({ table, n: 0 });
		}
		const [aRows] = await db.query(`SELECT COUNT(*)::int AS n FROM purchase_orders WHERE "companyId" = $1`, [
			b.admin.companyId,
		]);
		expect(aRows.n).toBe(0);
	});

	it("15. supplier groups are seeded, and a supplier's group and payable account must fit", async () => {
		const ctx = await setup();
		const groups = (await http().get("/masters/Supplier Group").set(auth(ctx.token)).expect(200)).body as {
			name: string;
		}[];
		expect(groups.map((row) => row.name).sort()).toEqual(
			[
				"All Supplier Groups",
				"Distributor",
				"Electrical",
				"Hardware",
				"Local",
				"Pharmaceutical",
				"Raw Material",
				"Services",
			].sort(),
		);
		const group = await api.ids(ctx.token, "Supplier Group");
		const save = (body: object) =>
			http().put(`/masters/Supplier/${ctx.supplier}`).set(auth(ctx.token)).send(body);
		await save({ supplierGroupId: group("All Supplier Groups") }).expect(400);
		await save({ payableAccountId: ctx.account("Cash") }).expect(400);
		const saved = await save({
			supplierGroupId: group("Local"),
			payableAccountId: ctx.account("Creditors"),
			country: "Nigeria",
		}).expect(200);
		expect(saved.body).toMatchObject({
			supplierGroup: "Local",
			payableAccount: "Creditors",
			country: "Nigeria",
		});
	});
});
