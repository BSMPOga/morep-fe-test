import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Selling: quotation, sales order (approval by preference), sales invoice (with credit notes), pricing rules,
// exchange rates and credit limits. Scenario numbers match docs/modules/selling.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

describe("selling (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let db: DataSource;

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
		db = app.get(DataSource);
	});

	afterAll(async () => {
		await app.close();
	});

	const http = () => api.http();

	async function setup() {
		const admin = await api.admin();
		const [account, warehouse, uom, group, priceList, customerGroup] = await Promise.all([
			api.ids(admin.token, "Account"),
			api.ids(admin.token, "Warehouse"),
			api.ids(admin.token, "UOM"),
			api.ids(admin.token, "Item Group"),
			api.ids(admin.token, "Price List"),
			api.ids(admin.token, "Customer Group"),
		]);
		const customer = await createCustomer(admin.token, {});
		const item = await api.stockItem(admin.token);
		return {
			admin,
			token: admin.token,
			account,
			warehouse,
			uom,
			group,
			priceList,
			customerGroup,
			customer,
			item,
		};
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	async function createCustomer(token: string, extra: object) {
		const body = { customerName: `Customer ${uniq()}`, ...extra };
		return (await http().post("/masters/Customer").set(auth(token)).send(body).expect(200)).body.id as string;
	}

	async function serviceItem(ctx: Ctx) {
		const body = {
			itemCode: `SVC-${uniq()}`,
			itemGroupId: ctx.group("Services"),
			stockUomId: ctx.uom("Nos"),
			isStockItem: false,
		};
		return (await http().post("/masters/Item").set(auth(ctx.token)).send(body).expect(200)).body.id as string;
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
		from: (source: string, name: string) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send({}),
	});

	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return name;
	}

	async function submitted(token: string, doctype: string, body: object) {
		const name = await draft(token, doctype, body);
		return (await doc(token, doctype).submit(name).expect(200)).body;
	}

	const stockRow = (ctx: Ctx, qty: string, rate: string) => ({
		itemId: ctx.item.id,
		qty,
		rate,
		warehouseId: ctx.warehouse("Stores"),
	});
	const orderBody = (ctx: Ctx, extra: object = {}) => ({
		customerId: ctx.customer,
		transactionDate: today(),
		deliveryDate: today(),
		items: [stockRow(ctx, "10", "50")],
		...extra,
	});
	const invoiceBody = (ctx: Ctx, items: object[], extra: object = {}) => ({
		customerId: ctx.customer,
		postingDate: today(),
		items,
		...extra,
	});

	// Stock to sell: a stock entry receiving qty at rate into Stores.
	async function receive(ctx: Ctx, qty: string, rate: string) {
		const body = {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [{ itemId: ctx.item.id, tWarehouseId: ctx.warehouse("Stores"), qty, basicRate: rate }],
		};
		await submitted(ctx.token, "Stock Entry", body);
	}

	const setPreferences = (token: string, body: object) =>
		http().put("/preferences").set(auth(token)).send(body);

	async function gl(companyId: string, voucherNo: string) {
		const rows = await db.query(
			`SELECT a.name AS account, to_char(g.debit, 'FM999999990.00') AS debit, to_char(g.credit, 'FM999999990.00') AS credit,
			 c.name AS "costCenter", cu.name AS customer, g."againstVoucherNo" AS against
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 LEFT JOIN cost_centers c ON c.id = g."costCenterId" LEFT JOIN customers cu ON cu.id = g."customerId"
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

	const stockBalance = async (companyId: string, itemId: string) =>
		(
			await db.query(
				`SELECT COALESCE(SUM("actualQty"), 0)::text AS qty, COALESCE(SUM("stockValueDifference"), 0)::text AS value
				 FROM stock_ledger_entries WHERE "companyId" = $1 AND "itemId" = $2`,
				[companyId, itemId],
			)
		)[0];

	it("1. a quotation becomes a sales order and shows as Ordered; an old one expires", async () => {
		const ctx = await setup();
		const quotation = await submitted(ctx.token, "Quotation", {
			customerId: ctx.customer,
			transactionDate: today(),
			items: [stockRow(ctx, "10", "50")],
		});
		expect(quotation.payload).toMatchObject({ status: "Open", grandTotal: "500" });
		const order = await doc(ctx.token, "Sales Order").from("Quotation", quotation.name).expect(200);
		expect(order.body.payload.items[0]).toMatchObject({
			qty: "10",
			rate: "50",
			quotationItemId: quotation.payload.items[0].id,
		});
		const done = await doc(ctx.token, "Sales Order").submit(order.body.name).expect(200);
		expect(done.body.payload.status).toBe("To Deliver and Bill");
		expect((await doc(ctx.token, "Quotation").get(quotation.name).expect(200)).body.payload.status).toBe(
			"Ordered",
		);
		await doc(ctx.token, "Quotation").cancel(quotation.name).expect(400);

		const old = await submitted(ctx.token, "Quotation", {
			customerId: ctx.customer,
			transactionDate: daysFromToday(-10),
			validTill: daysFromToday(-1),
			items: [stockRow(ctx, "1", "50")],
		});
		expect(old.payload.status).toBe("Expired");
		await doc(ctx.token, "Sales Order").from("Quotation", old.name).expect(400);
	});

	it("2. the approval preference decides whether a sales order needs a manager", async () => {
		const ctx = await setup();
		const user = await api.invite(ctx.token, [ctx.admin.roleId("Sales User")]);
		const manager = await api.invite(ctx.token, [ctx.admin.roleId("Sales Manager")]);
		const asUser = doc(user.token, "Sales Order");
		const asManager = doc(manager.token, "Sales Order");

		expect((await http().get("/preferences").set(auth(user.token)).expect(200)).body).toMatchObject({
			salesOrderApproval: "None",
			exchangeRateSource: "Manual",
			enforceCreditLimit: true,
		});
		const direct = await draft(user.token, "Sales Order", orderBody(ctx));
		await asUser.action(direct, "request-approval").expect(400);
		await asUser.submit(direct).expect(200);

		await setPreferences(user.token, { salesOrderApproval: "Always" }).expect(403);
		await setPreferences(manager.token, { exchangeRateSource: "Currency Exchange" }).expect(403);
		await setPreferences(manager.token, { salesOrderApproval: "Always" }).expect(200);
		const always = await draft(user.token, "Sales Order", orderBody(ctx));
		expect((await asUser.submit(always).expect(400)).body.message).toContain("needs approval");
		expect((await asUser.action(always, "request-approval").expect(200)).body.payload.status).toBe(
			"Pending Approval",
		);
		await asUser.action(always, "approve").expect(403);
		expect((await asManager.action(always, "approve").expect(200)).body.payload.status).toBe(
			"To Deliver and Bill",
		);

		await setPreferences(manager.token, { salesOrderApproval: "Above Amount" }).expect(400);
		await setPreferences(manager.token, {
			salesOrderApproval: "Above Amount",
			salesOrderApprovalAmount: "1000",
		}).expect(200);
		const small = await draft(user.token, "Sales Order", orderBody(ctx));
		await asUser.submit(small).expect(200);
		const large = await draft(
			user.token,
			"Sales Order",
			orderBody(ctx, { items: [stockRow(ctx, "30", "50")] }),
		);
		await asUser.submit(large).expect(400);
		await asUser.action(large, "request-approval").expect(200);
		expect((await asManager.action(large, "reject").expect(200)).body.payload.status).toBe("Rejected");
	});

	it("3. an invoice from an order bills it, never beyond what was ordered, at the order's rate", async () => {
		const ctx = await setup();
		const order = await submitted(ctx.token, "Sales Order", orderBody(ctx));
		const invoices = doc(ctx.token, "Sales Invoice");
		const mapped = await invoices.from("Sales Order", order.name).expect(200);
		const line = mapped.body.payload.items[0];
		await invoices.save(mapped.body.name, invoiceBody(ctx, [{ ...line, qty: "4" }])).expect(200);
		await invoices.submit(mapped.body.name).expect(200);
		expect(await gl(ctx.admin.companyId, mapped.body.name)).toEqual([
			expect.objectContaining({
				account: "Debtors",
				debit: "200.00",
				customer: expect.any(String),
				against: mapped.body.name,
			}),
			expect.objectContaining({ account: "Sales", credit: "200.00", costCenter: "Main" }),
		]);
		expect((await doc(ctx.token, "Sales Order").get(order.name).expect(200)).body.payload.perBilled).toBe(
			"40",
		);

		const second = await invoices.from("Sales Order", order.name).expect(200);
		await invoices.save(second.body.name, invoiceBody(ctx, [{ ...line, qty: "7" }])).expect(200);
		expect((await invoices.submit(second.body.name).expect(400)).body.message).toContain(
			"over the Sales Order",
		);
		await invoices.save(second.body.name, invoiceBody(ctx, [{ ...line, qty: "6", rate: "55" }])).expect(400);
		await doc(ctx.token, "Sales Order").cancel(order.name).expect(400);
		await invoices.cancel(mapped.body.name).expect(200);
		expect((await doc(ctx.token, "Sales Order").get(order.name).expect(200)).body.payload.perBilled).toBe(
			"0",
		);
	});

	it("4. an invoice updating stock delivers at FIFO cost and posts Cost of Goods Sold; cancel undoes both ledgers", async () => {
		const ctx = await setup();
		await receive(ctx, "5", "400");
		const order = await submitted(
			ctx.token,
			"Sales Order",
			orderBody(ctx, { items: [stockRow(ctx, "2", "600")] }),
		);
		const invoices = doc(ctx.token, "Sales Invoice");
		const mapped = await invoices.from("Sales Order", order.name).expect(200);
		const body = invoiceBody(ctx, mapped.body.payload.items, {
			updateStock: true,
			taxes: [{ chargeType: "On Net Total", accountHeadId: ctx.account("VAT"), rate: "5" }],
		});
		await invoices.save(mapped.body.name, body).expect(200);
		const done = await invoices.submit(mapped.body.name).expect(200);
		expect(done.body.payload).toMatchObject({
			grandTotal: "1260",
			outstandingAmount: "1260",
			status: "Unpaid",
		});
		expect(done.body.payload.items[0].incomingRate).toBe("400");
		expect(await gl(ctx.admin.companyId, mapped.body.name)).toEqual([
			expect.objectContaining({ account: "Cost of Goods Sold", debit: "800.00", costCenter: "Main" }),
			expect.objectContaining({ account: "Debtors", debit: "1260.00" }),
			expect.objectContaining({ account: "Sales", credit: "1200.00" }),
			expect.objectContaining({ account: "Stock In Hand", credit: "800.00" }),
			expect.objectContaining({ account: "VAT", credit: "60.00" }),
		]);
		expect(await stockBalance(ctx.admin.companyId, ctx.item.id)).toEqual({
			qty: "3.0000",
			value: "1200.0000",
		});
		expect((await doc(ctx.token, "Sales Order").get(order.name).expect(200)).body.payload).toMatchObject({
			perDelivered: "100",
			perBilled: "100",
			status: "Completed",
		});

		await invoices.cancel(mapped.body.name).expect(200);
		expect(await stockBalance(ctx.admin.companyId, ctx.item.id)).toEqual({
			qty: "5.0000",
			value: "2000.0000",
		});
		const [net] = await db.query(
			`SELECT SUM(debit - credit)::text AS net FROM gl_entries WHERE "companyId" = $1 AND "voucherNo" = $2`,
			[ctx.admin.companyId, mapped.body.name],
		);
		expect(net.net).toBe("0.0000");
		expect((await doc(ctx.token, "Sales Order").get(order.name).expect(200)).body.payload.status).toBe(
			"To Deliver and Bill",
		);
	});

	it("5. a credit note returns stock at the cost it was delivered at and reduces what is owed", async () => {
		const ctx = await setup();
		await receive(ctx, "10", "40");
		const invoices = doc(ctx.token, "Sales Invoice");
		const original = await submitted(
			ctx.token,
			"Sales Invoice",
			invoiceBody(ctx, [stockRow(ctx, "5", "100")], { updateStock: true }),
		);
		const note = await invoices.from("Sales Invoice", original.name).expect(200);
		expect(note.body.name).toMatch(/^ACC-SINV-RET-/);
		const row = note.body.payload.items[0];
		expect(row.qty).toBe("-5");
		await invoices.save(note.body.name, { ...note.body.payload, items: [{ ...row, qty: "-2" }] }).expect(200);
		expect((await invoices.submit(note.body.name).expect(200)).body.payload.status).toBe("Return");
		expect(await gl(ctx.admin.companyId, note.body.name)).toEqual([
			expect.objectContaining({ account: "Cost of Goods Sold", credit: "80.00" }),
			expect.objectContaining({ account: "Debtors", credit: "200.00", against: original.name }),
			expect.objectContaining({ account: "Sales", debit: "200.00" }),
			expect.objectContaining({ account: "Stock In Hand", debit: "80.00" }),
		]);
		expect(await stockBalance(ctx.admin.companyId, ctx.item.id)).toEqual({
			qty: "7.0000",
			value: "280.0000",
		});
		expect((await invoices.get(original.name).expect(200)).body.payload.outstandingAmount).toBe("300");

		const more = await invoices.from("Sales Invoice", original.name).expect(200);
		await invoices.save(more.body.name, { ...more.body.payload, items: [{ ...row, qty: "-4" }] }).expect(200);
		expect((await invoices.submit(more.body.name).expect(400)).body.message).toContain(
			"can still be returned",
		);
		await invoices.cancel(original.name).expect(400);
	});

	it("6. pricing rules discount the list rate by priority, quantity and customer", async () => {
		const ctx = await setup();
		const vip = ctx.customer;
		const other = await createCustomer(ctx.token, {});
		const masters = (doctype: string, body: object) =>
			http().post(`/masters/${doctype}`).set(auth(ctx.token)).send(body);
		await masters("Item Price", {
			itemId: ctx.item.id,
			priceListId: ctx.priceList("Standard Selling"),
			rate: "50",
		}).expect(200);
		const tenPercent = await masters("Pricing Rule", {
			title: "Products 10%",
			applyOn: "Item Group",
			items: [{ itemGroupId: ctx.group("Products") }],
			minQty: "5",
			priority: 1,
			rateOrDiscount: "Discount Percentage",
			discountPercentage: "10",
		}).expect(200);
		const vipRate = await masters("Pricing Rule", {
			title: "VIP rate",
			applyOn: "Item Code",
			items: [{ itemId: ctx.item.id }],
			applicableFor: "Customer",
			customerId: vip,
			priority: 2,
			rateOrDiscount: "Rate",
			rate: "42",
		}).expect(200);
		await masters("Pricing Rule", {
			title: "Bad",
			applyOn: "Item Code",
			items: [{ itemGroupId: ctx.group("Products") }],
			rateOrDiscount: "Rate",
			rate: "1",
		}).expect(400);

		const quote = async (customerId: string, qty: string, status: number, extra: object = {}) => {
			const quotations = doc(ctx.token, "Quotation");
			const name = await quotations.create();
			return quotations
				.save(name, {
					customerId,
					transactionDate: today(),
					sellingPriceListId: ctx.priceList("Standard Selling"),
					items: [{ itemId: ctx.item.id, qty }],
					...extra,
				})
				.expect(status);
		};
		expect((await quote(vip, "10", 200)).body.payload.items[0]).toMatchObject({
			rate: "42",
			pricingRuleId: vipRate.body.id,
		});
		expect((await quote(other, "10", 200)).body.payload.items[0]).toMatchObject({
			priceListRate: "50",
			discountPercentage: "10",
			rate: "45",
			pricingRuleId: tenPercent.body.id,
		});
		expect((await quote(other, "2", 200)).body.payload.items[0]).toMatchObject({
			rate: "50",
			pricingRuleId: null,
		});
		const ignored = await quote(other, "10", 200, {
			ignorePricingRule: true,
			items: [{ itemId: ctx.item.id, qty: "10", rate: "47" }],
		});
		expect(ignored.body.payload.items[0]).toMatchObject({ rate: "47", pricingRuleId: null });

		await masters("Pricing Rule", {
			title: "Same priority",
			applyOn: "Item Code",
			items: [{ itemId: ctx.item.id }],
			priority: 1,
			rateOrDiscount: "Discount Amount",
			discountAmount: "1",
		}).expect(200);
		expect((await quote(other, "10", 400)).body.message).toContain("Multiple pricing rules apply");
	});

	it("7. exchange rates are typed by hand, or filled from Currency Exchange when the preference says so", async () => {
		const ctx = await setup();
		const service = await serviceItem(ctx);
		const usdCustomer = await createCustomer(ctx.token, { defaultCurrency: "USD" });
		const invoices = doc(ctx.token, "Sales Invoice");
		const name = await invoices.create();
		const body = {
			customerId: usdCustomer,
			postingDate: today(),
			items: [{ itemId: service, qty: "1", rate: "100" }],
		};
		expect((await invoices.save(name, body).expect(400)).body.message).toContain(
			"Exchange rate from USD to NGN is required",
		);

		await setPreferences(ctx.token, { exchangeRateSource: "Currency Exchange" }).expect(200);
		const noRate = await invoices.save(name, body).expect(400);
		expect(noRate.body.message).toContain("No selling exchange rate from USD to NGN");
		const rates = (b: object) => http().post("/masters/Currency Exchange").set(auth(ctx.token)).send(b);
		await rates({
			date: daysFromToday(-5),
			fromCurrency: "USD",
			toCurrency: "NGN",
			exchangeRate: "1500",
		}).expect(200);
		await rates({
			date: daysFromToday(5),
			fromCurrency: "USD",
			toCurrency: "NGN",
			exchangeRate: "1600",
		}).expect(200);
		await rates({ date: today(), fromCurrency: "USD", toCurrency: "USD", exchangeRate: "1" }).expect(400);
		expect((await invoices.save(name, body).expect(200)).body.payload).toMatchObject({
			conversionRate: "1500",
			baseGrandTotal: "150000",
		});
		const lookup = await http()
			.get("/currency-exchange/rate")
			.query({ from: "USD", to: "NGN", date: today(), side: "selling" })
			.set(auth(ctx.token))
			.expect(200);
		expect(lookup.body).toEqual({ rate: "1500" });

		// Buying fills its rate the same way.
		const supplier = (
			await http()
				.post("/masters/Supplier")
				.set(auth(ctx.token))
				.send({ supplierName: `S ${uniq()}`, defaultCurrency: "USD" })
				.expect(200)
		).body.id;
		const purchase = await draft(ctx.token, "Purchase Invoice", {
			supplierId: supplier,
			postingDate: today(),
			items: [{ itemId: service, qty: "1", rate: "10" }],
		});
		expect(
			(await doc(ctx.token, "Purchase Invoice").get(purchase).expect(200)).body.payload.conversionRate,
		).toBe("1500");
	});

	it("8. credit limits count the receivable balance and unbilled orders, unless the preference turns them off", async () => {
		const ctx = await setup();
		const service = await serviceItem(ctx);
		const limited = await createCustomer(ctx.token, { creditLimit: "1000" });
		const bill = (customerId: string, rate: string) =>
			draft(ctx.token, "Sales Invoice", {
				customerId,
				postingDate: today(),
				items: [{ itemId: service, qty: "1", rate }],
			});
		const invoices = doc(ctx.token, "Sales Invoice");
		await invoices.submit(await bill(limited, "800")).expect(200);
		const over = await invoices.submit(await bill(limited, "300")).expect(400);
		expect(over.body.message).toContain("Credit limit crossed");
		await setPreferences(ctx.token, { enforceCreditLimit: false }).expect(200);
		await invoices.submit(await bill(limited, "300")).expect(200);
		await setPreferences(ctx.token, { enforceCreditLimit: true }).expect(200);

		const orders = doc(ctx.token, "Sales Order");
		const ordering = await createCustomer(ctx.token, { creditLimit: "1000" });
		const order = (customerId: string, rate: string) =>
			draft(ctx.token, "Sales Order", {
				...orderBody(ctx),
				customerId,
				items: [{ itemId: service, qty: "1", rate }],
			});
		await orders.submit(await order(ordering, "700")).expect(200);
		await orders.submit(await order(ordering, "400")).expect(400);
		await http()
			.put(`/masters/Customer/${ordering}`)
			.set(auth(ctx.token))
			.send({ bypassCreditLimitCheck: true })
			.expect(200);
		await orders.submit(await order(ordering, "400")).expect(200);

		await http()
			.put(`/masters/Customer Group/${ctx.customerGroup("Individual")}`)
			.set(auth(ctx.token))
			.send({ creditLimit: "100" })
			.expect(200);
		const individual = await createCustomer(ctx.token, { customerGroupId: ctx.customerGroup("Individual") });
		await invoices.submit(await bill(individual, "150")).expect(400);
	});

	it("9. the rounded total is what the customer owes; the difference goes to Round Off", async () => {
		const ctx = await setup();
		const service = await serviceItem(ctx);
		const invoice = await submitted(
			ctx.token,
			"Sales Invoice",
			invoiceBody(ctx, [{ itemId: service, qty: "1", rate: "10.33" }]),
		);
		expect(invoice.payload).toMatchObject({
			grandTotal: "10.33",
			roundedTotal: "10",
			roundingAdjustment: "-0.33",
		});
		expect(await gl(ctx.admin.companyId, invoice.name)).toEqual([
			expect.objectContaining({ account: "Debtors", debit: "10.00" }),
			expect.objectContaining({ account: "Round Off", debit: "0.33" }),
			expect.objectContaining({ account: "Sales", credit: "10.33" }),
		]);
	});

	it("10. validations", async () => {
		const ctx = await setup();
		const orders = doc(ctx.token, "Sales Order");
		const name = await orders.create();
		const notForSale = (
			await http()
				.post("/masters/Item")
				.set(auth(ctx.token))
				.send({
					itemCode: `NS-${uniq()}`,
					itemGroupId: ctx.group("Products"),
					stockUomId: ctx.uom("Nos"),
					isSalesItem: false,
				})
				.expect(200)
		).body.id;
		const row = stockRow(ctx, "1", "1");
		const tries: [object, string][] = [
			[orderBody(ctx, { items: [{ ...row, itemId: notForSale }] }), "not a sales item"],
			[orderBody(ctx, { items: [{ ...row, warehouseId: null }] }), "Warehouse is required"],
			[orderBody(ctx, { deliveryDate: daysFromToday(-1) }), "Delivery date"],
			[orderBody(ctx, { customerId: await createCustomer(ctx.token, { disabled: true }) }), "is disabled"],
		];
		for (const [body, message] of tries) {
			expect((await orders.save(name, body).expect(400)).body.message).toContain(message);
		}
		await orders.save(name, { customerId: ctx.customer }).expect(422);
		await http()
			.post("/masters/Customer")
			.set(auth(ctx.token))
			.send({ customerName: "Grouped", customerGroupId: ctx.customerGroup("All Customer Groups") })
			.expect(400);
	});

	it("11. a sales order on hold or closed cannot be invoiced until it is resumed or reopened", async () => {
		const ctx = await setup();
		const order = await submitted(ctx.token, "Sales Order", orderBody(ctx));
		const orders = doc(ctx.token, "Sales Order");
		const invoices = doc(ctx.token, "Sales Invoice");
		expect((await orders.action(order.name, "hold").expect(200)).body.payload.status).toBe("On Hold");
		await invoices.from("Sales Order", order.name).expect(400);
		await orders.action(order.name, "resume").expect(200);
		expect((await orders.action(order.name, "close").expect(200)).body.payload.status).toBe("Closed");
		await invoices.from("Sales Order", order.name).expect(400);
		await orders.action(order.name, "reopen").expect(200);
		await invoices.from("Sales Order", order.name).expect(200);
		await orders.action(order.name, "nonsense").expect(404);
	});

	it("12. sales invoices belong to Accounts", async () => {
		const ctx = await setup();
		const salesUser = await api.invite(ctx.token, [ctx.admin.roleId("Sales User")]);
		const accountsUser = await api.invite(ctx.token, [ctx.admin.roleId("Accounts User")]);
		await http().post("/documents/Sales Invoice").set(auth(salesUser.token)).expect(403);
		await http().post("/documents/Sales Invoice").set(auth(accountsUser.token)).expect(200);
		await http().post("/documents/Sales Order").set(auth(salesUser.token)).expect(200);
		await http().post("/documents/Sales Order").set(auth(accountsUser.token)).expect(403);
	});

	it("13. company isolation", async () => {
		const a = await setup();
		const b = await setup();
		const quotation = await submitted(a.token, "Quotation", {
			customerId: a.customer,
			transactionDate: today(),
			items: [stockRow(a, "1", "5")],
		});
		const order = await submitted(a.token, "Sales Order", orderBody(a));
		const invoice = await draft(a.token, "Sales Invoice", invoiceBody(a, [stockRow(a, "1", "5")]));
		await doc(b.token, "Quotation").get(quotation.name).expect(404);
		await doc(b.token, "Sales Order").get(order.name).expect(404);
		await doc(b.token, "Sales Order").action(order.name, "hold").expect(404);
		await doc(b.token, "Sales Invoice").submit(invoice).expect(404);
		await doc(b.token, "Sales Invoice").from("Sales Order", order.name).expect(404);
		const own = await doc(b.token, "Sales Order").create();
		expect(
			(
				await doc(b.token, "Sales Order")
					.save(own, orderBody(b, { customerId: a.customer }))
					.expect(400)
			).body.message,
		).toContain("Customer does not exist");

		// A's pricing rule and exchange rate never reach B.
		await http()
			.post("/masters/Pricing Rule")
			.set(auth(a.token))
			.send({
				title: "A only",
				applyOn: "Item Group",
				items: [{ itemGroupId: a.group("Products") }],
				rateOrDiscount: "Rate",
				rate: "1",
			})
			.expect(200);
		const bQuote = await draft(b.token, "Quotation", {
			customerId: b.customer,
			transactionDate: today(),
			items: [stockRow(b, "1", "5")],
		});
		expect((await doc(b.token, "Quotation").get(bQuote).expect(200)).body.payload.items[0]).toMatchObject({
			rate: "5",
			pricingRuleId: null,
		});
		await http()
			.post("/masters/Currency Exchange")
			.set(auth(a.token))
			.send({ date: today(), fromCurrency: "USD", toCurrency: "NGN", exchangeRate: "1500" })
			.expect(200);
		const lookup = await http()
			.get("/currency-exchange/rate")
			.query({ from: "USD", to: "NGN", date: today(), side: "selling" })
			.set(auth(b.token))
			.expect(200);
		expect(lookup.body).toEqual({ rate: null });
	});

	it("14. registration seeds the customer groups", async () => {
		const ctx = await setup();
		const groups = (await http().get("/masters/Customer Group").set(auth(ctx.token)).expect(200)).body as {
			name: string;
		}[];
		expect(groups.map((row) => row.name).sort()).toEqual([
			"All Customer Groups",
			"Commercial",
			"Government",
			"Individual",
			"Non Profit",
		]);
	});
});
