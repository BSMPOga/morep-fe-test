import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Payment terms: templates, schedules on orders and invoices, payments against a term, and ageing by term.
// Scenario numbers match docs/modules/payment-terms.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysAhead = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
// The last day of this month plus some days.
const monthEndPlus = (days: number) => {
	const now = new Date();
	const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
	end.setUTCDate(end.getUTCDate() + days);
	return end.toISOString().slice(0, 10);
};

describe("payment terms (e2e)", () => {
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
		from: (source: string, name: string) =>
			http().post(`/documents/${doctype}/from/${source}/${name}`).set(auth(token)).send({}),
	});

	async function draft(token: string, doctype: string, body: object) {
		const docs = doc(token, doctype);
		const name = await docs.create();
		await docs.save(name, body).expect(200);
		return (await docs.get(name).expect(200)).body as Body;
	}

	async function submitted(token: string, doctype: string, body: object) {
		const made = await draft(token, doctype, body);
		return (await doc(token, doctype).submit(made.name).expect(200)).body as Body;
	}

	const refused = async (request: PromiseLike<{ status: number; body: { message: string } }>) => {
		const res = await request;
		expect(res.status).toBe(400);
		return res.body.message;
	};

	async function setup(allocate = false) {
		const admin = await api.admin();
		const token = admin.token;
		const [group, uom] = await Promise.all([api.ids(token, "Item Group"), api.ids(token, "UOM")]);
		const advance = await master(token, "Payment Term", {
			paymentTermName: `Advance ${uniq()}`,
			invoicePortion: "40",
			dueDateBasedOn: "Day(s) after invoice date",
			creditDays: 0,
		});
		const balance = await master(token, "Payment Term", {
			paymentTermName: `Net 30 ${uniq()}`,
			invoicePortion: "60",
			dueDateBasedOn: "Day(s) after invoice date",
			creditDays: 30,
		});
		const template = await master(token, "Payment Terms Template", {
			templateName: `40/60 ${uniq()}`,
			allocatePaymentBasedOnPaymentTerms: allocate,
			terms: [{ paymentTermId: advance.id }, { paymentTermId: balance.id }],
		});
		const customer = await master(token, "Customer", {
			customerName: `Customer ${uniq()}`,
			paymentTermsTemplateId: template.id,
		});
		const service = await master(token, "Item", {
			itemCode: `SVC-${uniq()}`,
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			isStockItem: false,
		});
		return { admin, token, advance, balance, template, customer, service };
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const invoice = (ctx: Ctx, extra: object = {}) =>
		submitted(ctx.token, "Sales Invoice", {
			customerId: ctx.customer.id,
			postingDate: today(),
			items: [{ itemId: ctx.service.id, qty: "1", rate: "1000" }],
			...extra,
		});

	const schedule = async (ctx: Ctx, name: string) =>
		(
			(await doc(ctx.token, "Sales Invoice").get(name).expect(200)).body.payload.paymentSchedule as Body[]
		).map((row) => [row.dueDate, row.paymentAmount, row.paidAmount, row.outstanding]);

	const pay = (ctx: Ctx, invoiceId: string, amount: string, paymentTermId?: string) =>
		doc(ctx.token, "Payment Entry")
			.create()
			.then(async (name) => {
				const res = await doc(ctx.token, "Payment Entry").save(name, {
					paymentType: "Receive",
					postingDate: today(),
					partyType: "Customer",
					partyId: ctx.customer.id,
					paidAmount: amount,
					references: [
						{
							referenceType: "Sales Invoice",
							referenceId: invoiceId,
							allocatedAmount: amount,
							paymentTermId,
						},
					],
				});
				return res.status === 200 ? doc(ctx.token, "Payment Entry").submit(name) : res;
			});

	it("1. an invoice takes its customer's template: a schedule by portion, due on its last term", async () => {
		const ctx = await setup();
		const sold = await invoice(ctx);
		expect(sold.payload.paymentTermsTemplateId).toBe(ctx.template.id);
		expect(sold.payload.dueDate).toBe(daysAhead(30));
		expect(await schedule(ctx, sold.name)).toEqual([
			[today(), "400", "0", "400"],
			[daysAhead(30), "600", "0", "600"],
		]);

		const invoices = doc(ctx.token, "Sales Invoice");
		const typed = await invoices.create();
		const base = {
			customerId: ctx.customer.id,
			postingDate: today(),
			items: [{ itemId: ctx.service.id, qty: "1", rate: "1000" }],
		};
		expect(
			await refused(
				invoices.save(typed, {
					...base,
					paymentSchedule: [
						{ dueDate: daysAhead(10), paymentAmount: "300" },
						{ dueDate: daysAhead(20), paymentAmount: "300" },
					],
				}),
			),
		).toBe("Total Payment Amount in Payment Schedule must be equal to Grand / Rounded Total");
		expect(
			await refused(
				invoices.save(typed, {
					...base,
					paymentSchedule: [
						{ dueDate: daysAhead(10), invoicePortion: "50" },
						{ dueDate: daysAhead(10), invoicePortion: "50" },
					],
				}),
			),
		).toMatch(/Rows with duplicate due dates/);
		await invoices
			.save(typed, {
				...base,
				paymentSchedule: [
					{ dueDate: daysAhead(10), paymentAmount: "250" },
					{ dueDate: daysAhead(20), paymentAmount: "750" },
				],
			})
			.expect(200);
		const custom = (await invoices.get(typed).expect(200)).body.payload;
		expect(custom.paymentTermsTemplateId).toBeNull();
		expect(custom.dueDate).toBe(daysAhead(20));
		expect(custom.paymentSchedule.map((row: Body) => row.invoicePortion)).toEqual(["25", "75"]);

		const bad = await http()
			.post("/masters/Payment Terms Template")
			.set(auth(ctx.token))
			.send({ templateName: `Bad ${uniq()}`, terms: [{ paymentTermId: ctx.advance.id }] })
			.expect(400);
		expect(bad.body.message).toBe("Combined invoice portion must equal 100%");
	});

	it("2. a payment naming a term pays that term; one without settles the oldest due first", async () => {
		const ctx = await setup();
		const sold = await invoice(ctx);
		expect(await refused(pay(ctx, sold.id, "700", ctx.balance.id))).toMatch(
			/Allocated amount 700.00 cannot be greater than outstanding amount 600.00 for payment term/,
		);
		await pay(ctx, sold.id, "600", ctx.balance.id).then((res) => expect(res.status).toBe(200));
		expect(await schedule(ctx, sold.name)).toEqual([
			[today(), "400", "0", "400"],
			[daysAhead(30), "600", "600", "0"],
		]);
		await pay(ctx, sold.id, "300").then((res) => expect(res.status).toBe(200));
		expect(await schedule(ctx, sold.name)).toEqual([
			[today(), "400", "300", "100"],
			[daysAhead(30), "600", "600", "0"],
		]);
	});

	it("3. a template that allocates by terms makes one payment reference per term still owed", async () => {
		const ctx = await setup(true);
		const sold = await invoice(ctx);
		await pay(ctx, sold.id, "100", ctx.advance.id).then((res) => expect(res.status).toBe(200));
		const payment = (await doc(ctx.token, "Payment Entry").from("Sales Invoice", sold.name).expect(200)).body;
		expect(payment.payload.references.map((row: Body) => [row.paymentTermId, row.allocatedAmount])).toEqual([
			[ctx.advance.id, "300"],
			[ctx.balance.id, "600"],
		]);
		await doc(ctx.token, "Payment Entry").submit(payment.name).expect(200);
		expect((await doc(ctx.token, "Sales Invoice").get(sold.name).expect(200)).body.payload.status).toBe(
			"Paid",
		);
	});

	it("4. receivables by payment terms show each term with its own due date", async () => {
		const ctx = await setup();
		const sold = await invoice(ctx);
		await pay(ctx, sold.id, "100").then((res) => expect(res.status).toBe(200));
		const rows = (
			await http()
				.get(`/accounts/receivable?partyId=${ctx.customer.id}&basedOnPaymentTerms=true`)
				.set(auth(ctx.token))
				.expect(200)
		).body.rows as Body[];
		expect(rows.map((row) => [row.voucherNo, row.paymentTerm, row.dueDate, row.outstanding])).toEqual([
			[sold.name, ctx.advance.name, today(), "300.00"],
			[sold.name, ctx.balance.name, daysAhead(30), "600.00"],
		]);
		const plain = (
			await http().get(`/accounts/receivable?partyId=${ctx.customer.id}`).set(auth(ctx.token)).expect(200)
		).body.rows as Body[];
		expect(plain.map((row) => [row.dueDate, row.outstanding])).toEqual([[daysAhead(30), "900.00"]]);
	});

	it("5. orders carry their template to the invoice; month-end terms count from the end of the month", async () => {
		const ctx = await setup();
		const monthEnd = await master(ctx.token, "Payment Term", {
			paymentTermName: `EOM+10 ${uniq()}`,
			invoicePortion: "100",
			dueDateBasedOn: "Day(s) after the end of the invoice month",
			creditDays: 10,
		});
		const eom = await master(ctx.token, "Payment Terms Template", {
			templateName: `EOM ${uniq()}`,
			terms: [{ paymentTermId: monthEnd.id }],
		});
		const order = await submitted(ctx.token, "Sales Order", {
			customerId: ctx.customer.id,
			transactionDate: today(),
			deliveryDate: today(),
			paymentTermsTemplateId: eom.id,
			items: [{ itemId: ctx.service.id, qty: "1", rate: "500" }],
		});
		expect(order.payload.paymentSchedule.map((row: Body) => row.dueDate)).toEqual([monthEndPlus(10)]);
		const billed = (await doc(ctx.token, "Sales Invoice").from("Sales Order", order.name).expect(200)).body;
		expect(billed.payload.paymentTermsTemplateId).toBe(eom.id);
		expect(billed.payload.dueDate).toBe(monthEndPlus(10));

		const supplier = await master(ctx.token, "Supplier", {
			supplierName: `Supplier ${uniq()}`,
			paymentTermsTemplateId: ctx.template.id,
		});
		const bill = await draft(ctx.token, "Purchase Invoice", {
			supplierId: supplier.id,
			postingDate: today(),
			items: [{ itemId: ctx.service.id, qty: "2", rate: "50" }],
		});
		expect(bill.payload.paymentSchedule.map((row: Body) => row.paymentAmount)).toEqual(["40", "60"]);
		// A debit note has no schedule.
		const submittedBill = (await doc(ctx.token, "Purchase Invoice").submit(bill.name).expect(200)).body;
		const debit = (
			await doc(ctx.token, "Purchase Invoice").from("Purchase Invoice", submittedBill.name).expect(200)
		).body;
		expect(debit.payload.paymentSchedule).toEqual([]);
	});
});
