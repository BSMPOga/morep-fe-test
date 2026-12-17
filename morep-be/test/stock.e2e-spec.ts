import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Stock: purchase receipts and delivery notes (with their returns and billing), stock entries, reconciliation,
// batches, serial numbers, no backdating, the reports, CWIP, asset capitalization and repair spare parts. Scenario
// numbers match docs/modules/stock.md. Stock postings are dated today unless a scenario needs older stock.
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const daysAhead = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const LAST_YEAR = new Date().getUTCFullYear() - 1;

describe("stock (e2e)", () => {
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

	const master = async (token: string, doctype: string, body: object) =>
		(await http().post(`/masters/${doctype}`).set(auth(token)).send(body).expect(200)).body as {
			id: string;
			name: string;
			[key: string]: unknown;
		};

	async function setup() {
		const admin = await api.admin();
		const token = admin.token;
		const [account, warehouse, uom, group] = await Promise.all([
			api.ids(token, "Account"),
			api.ids(token, "Warehouse"),
			api.ids(token, "UOM"),
			api.ids(token, "Item Group"),
		]);
		const supplier = await master(token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		const customer = await master(token, "Customer", { customerName: `Customer ${uniq()}` });
		const item = await api.stockItem(token);
		return {
			admin,
			token,
			account,
			warehouse,
			uom,
			group,
			supplier: supplier.id,
			customer: customer.id,
			item,
			stores: warehouse("Stores"),
			goods: warehouse("Finished Goods"),
		};
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const newItem = (ctx: Ctx, extra: object = {}) =>
		master(ctx.token, "Item", {
			itemCode: `ITEM-${uniq()}`,
			itemGroupId: ctx.group("Products"),
			stockUomId: ctx.uom("Nos"),
			...extra,
		});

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

	// A draft made from a source document, saved with changes and submitted.
	async function fromSubmitted(
		token: string,
		doctype: string,
		source: string,
		name: string,
		change: (body: Record<string, unknown>) => object = (body) => body,
	) {
		const made = (await doc(token, doctype).from(source, name).expect(200)).body;
		await doc(token, doctype).save(made.name, change(made.payload)).expect(200);
		return (await doc(token, doctype).submit(made.name).expect(200)).body;
	}

	const receipt = (ctx: Ctx, itemId: string, qty: string, rate: string, extra: object = {}) =>
		submitted(ctx.token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [{ itemId, tWarehouseId: ctx.stores, qty, basicRate: rate, ...extra }],
		});

	const issue = (ctx: Ctx, itemId: string, qty: string, extra: object = {}) =>
		submitted(ctx.token, "Stock Entry", {
			purpose: "Material Issue",
			postingDate: today(),
			items: [{ itemId, sWarehouseId: ctx.stores, qty, ...extra }],
		});

	// A voucher's GL rows (debit and credit per account), checking it balances.
	async function gl(companyId: string, voucherNo: string) {
		const rows = await db.query(
			`SELECT a.name AS account, to_char(SUM(g.debit), 'FM999999990.00') AS debit,
				to_char(SUM(g.credit), 'FM999999990.00') AS credit
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 AND NOT g."isReversal" GROUP BY a.name ORDER BY a.name`,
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

	// Debit less credit on an account, over every voucher (reversals included).
	const balance = async (companyId: string, account: string) =>
		(
			await db.query(
				`SELECT to_char(COALESCE(SUM(g.debit - g.credit), 0), 'FM999999990.00') AS net FROM gl_entries g
				 JOIN accounts a ON a.id = g."accountId" WHERE g."companyId" = $1 AND a.name = $2`,
				[companyId, account],
			)
		)[0].net as string;

	// What the stock ledger holds of an item in a warehouse.
	const stock = async (itemId: string, warehouseId: string) => {
		const [row] = await db.query(
			`SELECT to_char(COALESCE(SUM("actualQty"), 0), 'FM999999990.####') AS qty,
				to_char(COALESCE(SUM("stockValueDifference"), 0), 'FM999999990.00') AS value
			 FROM stock_ledger_entries WHERE "itemId" = $1 AND "warehouseId" = $2`,
			[itemId, warehouseId],
		);
		return { qty: row.qty.replace(/\.$/, ""), value: row.value };
	};

	const status = async (token: string, doctype: string, name: string) =>
		(await doc(token, doctype).get(name).expect(200)).body.payload.status as string;

	async function approvedOrder(ctx: Ctx, itemId: string, qty = "10", rate = "50") {
		const name = await draft(ctx.token, "Purchase Order", {
			supplierId: ctx.supplier,
			transactionDate: today(),
			scheduleDate: today(),
			items: [{ itemId, qty, rate, warehouseId: ctx.stores }],
		});
		const orders = doc(ctx.token, "Purchase Order");
		await orders.action(name, "workflow", { action: "Request Approval" }).expect(200);
		await orders.action(name, "workflow", { action: "Approve" }).expect(200);
		return name;
	}

	async function lastYear(ctx: Ctx) {
		await master(ctx.token, "Fiscal Year", {
			year: String(LAST_YEAR),
			startDate: `${LAST_YEAR}-01-01`,
			endDate: `${LAST_YEAR}-12-31`,
		});
	}

	it("1. a receipt made from an order, then billed; cancelling is refused while the invoice stands", async () => {
		const ctx = await setup();
		const order = await approvedOrder(ctx, ctx.item.id);
		const received = await fromSubmitted(ctx.token, "Purchase Receipt", "Purchase Order", order);
		expect(await gl(ctx.admin.companyId, received.name)).toEqual([
			{ account: "Stock In Hand", debit: "500.00", credit: "0.00" },
			{ account: "Stock Received But Not Billed", debit: "0.00", credit: "500.00" },
		]);
		expect(received.payload.status).toBe("To Bill");
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "10", value: "500.00" });
		expect(await status(ctx.token, "Purchase Order", order)).toBe("To Bill");
		const again = await doc(ctx.token, "Purchase Receipt").from("Purchase Order", order).expect(400);
		expect(again.body.message).toMatch(/fully received/);

		const invoice = await fromSubmitted(ctx.token, "Purchase Invoice", "Purchase Receipt", received.name);
		expect(await gl(ctx.admin.companyId, invoice.name)).toEqual([
			{ account: "Creditors", debit: "0.00", credit: "500.00" },
			{ account: "Stock Received But Not Billed", debit: "500.00", credit: "0.00" },
		]);
		expect(await status(ctx.token, "Purchase Receipt", received.name)).toBe("Completed");
		expect(await status(ctx.token, "Purchase Order", order)).toBe("Completed");
		const refused = await doc(ctx.token, "Purchase Receipt").cancel(received.name).expect(400);
		expect(refused.body.message).toMatch(/Purchase Invoice .* is made against it/);

		await doc(ctx.token, "Purchase Invoice").cancel(invoice.name).expect(200);
		await doc(ctx.token, "Purchase Receipt").cancel(received.name).expect(200);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "0", value: "0.00" });
		for (const account of ["Stock In Hand", "Stock Received But Not Billed", "Creditors"]) {
			expect(await balance(ctx.admin.companyId, account)).toBe("0.00");
		}
		expect(await status(ctx.token, "Purchase Order", order)).toBe("To Receive and Bill");
	});

	it("2. a purchase return takes stock out and gives the order back its quantity", async () => {
		const ctx = await setup();
		const order = await approvedOrder(ctx, ctx.item.id);
		const received = await fromSubmitted(ctx.token, "Purchase Receipt", "Purchase Order", order);
		const returned = await fromSubmitted(
			ctx.token,
			"Purchase Receipt",
			"Purchase Receipt",
			received.name,
			(body) => ({
				...body,
				items: (body.items as object[]).map((row) => ({ ...row, qty: "-4" })),
			}),
		);
		expect(returned.name).toMatch(/^MAT-PR-RET-/);
		expect(returned.payload.status).toBe("Return");
		expect(await gl(ctx.admin.companyId, returned.name)).toEqual([
			{ account: "Stock In Hand", debit: "0.00", credit: "200.00" },
			{ account: "Stock Received But Not Billed", debit: "200.00", credit: "0.00" },
		]);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "6", value: "300.00" });
		const original = (await doc(ctx.token, "Purchase Receipt").get(received.name).expect(200)).body.payload;
		expect(original.items[0].returnedQty).toBe("4");
		expect(original.perReturned).toBe("40");
		const ordered = (await doc(ctx.token, "Purchase Order").get(order).expect(200)).body.payload;
		expect(ordered.items[0].receivedQty).toBe("6");

		const more = (
			await doc(ctx.token, "Purchase Receipt").from("Purchase Receipt", received.name).expect(200)
		).body;
		await doc(ctx.token, "Purchase Receipt")
			.save(more.name, {
				...more.payload,
				items: more.payload.items.map((row: object) => ({ ...row, qty: "-7" })),
			})
			.expect(200);
		const tooMany = await doc(ctx.token, "Purchase Receipt").submit(more.name).expect(400);
		expect(tooMany.body.message).toMatch(/only 6 of item .* can still be returned/);
	});

	it("3. a delivery note takes FIFO stock, is billed without moving stock, and a return brings it back", async () => {
		const ctx = await setup();
		await receipt(ctx, ctx.item.id, "10", "50");
		await receipt(ctx, ctx.item.id, "10", "60");
		const order = (
			await submitted(ctx.token, "Sales Order", {
				customerId: ctx.customer,
				transactionDate: today(),
				deliveryDate: today(),
				items: [{ itemId: ctx.item.id, qty: "15", rate: "100", warehouseId: ctx.stores }],
			})
		).name;
		const note = await fromSubmitted(ctx.token, "Delivery Note", "Sales Order", order);
		expect(await gl(ctx.admin.companyId, note.name)).toEqual([
			{ account: "Cost of Goods Sold", debit: "800.00", credit: "0.00" },
			{ account: "Stock In Hand", debit: "0.00", credit: "800.00" },
		]);
		const delivered = (await doc(ctx.token, "Delivery Note").get(note.name).expect(200)).body.payload;
		expect(delivered.items[0].incomingRate).toMatch(/^53\.333/);
		expect(await status(ctx.token, "Sales Order", order)).toBe("To Bill");

		const invoice = await fromSubmitted(ctx.token, "Sales Invoice", "Delivery Note", note.name);
		expect(invoice.payload.updateStock).toBe(false);
		expect(await gl(ctx.admin.companyId, invoice.name)).toEqual([
			{ account: "Debtors", debit: "1500.00", credit: "0.00" },
			{ account: "Sales", debit: "0.00", credit: "1500.00" },
		]);
		expect(await status(ctx.token, "Delivery Note", note.name)).toBe("Completed");
		expect(await status(ctx.token, "Sales Order", order)).toBe("Completed");

		const tooMuch = await draft(ctx.token, "Delivery Note", {
			customerId: ctx.customer,
			postingDate: today(),
			items: [{ itemId: ctx.item.id, qty: "10", rate: "100", warehouseId: ctx.stores }],
		});
		const short = await doc(ctx.token, "Delivery Note").submit(tooMuch).expect(400);
		expect(short.body.message).toMatch(/Insufficient stock/);

		const back = await fromSubmitted(ctx.token, "Delivery Note", "Delivery Note", note.name, (body) => ({
			...body,
			items: (body.items as object[]).map((row) => ({ ...row, qty: "-5" })),
		}));
		expect(await gl(ctx.admin.companyId, back.name)).toEqual([
			{ account: "Cost of Goods Sold", debit: "0.00", credit: "266.67" },
			{ account: "Stock In Hand", debit: "266.67", credit: "0.00" },
		]);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "10", value: "566.67" });
	});

	it("4. stock entries: receipt with additional costs, issue, transfer, repack; the refusals", async () => {
		const ctx = await setup();
		const freight = ctx.account("Freight and Forwarding Charges");
		const received = await submitted(ctx.token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [{ itemId: ctx.item.id, tWarehouseId: ctx.stores, qty: "10", basicRate: "20" }],
			additionalCosts: [{ expenseAccountId: freight, amount: "30" }],
		});
		expect(received.payload.items[0]).toMatchObject({
			basicAmount: "200",
			additionalCost: "30",
			amount: "230",
		});
		expect(await gl(ctx.admin.companyId, received.name)).toEqual([
			{ account: "Freight and Forwarding Charges", debit: "0.00", credit: "30.00" },
			{ account: "Stock Adjustment", debit: "0.00", credit: "200.00" },
			{ account: "Stock In Hand", debit: "230.00", credit: "0.00" },
		]);
		const issued = await issue(ctx, ctx.item.id, "2");
		expect(await gl(ctx.admin.companyId, issued.name)).toEqual([
			{ account: "Stock Adjustment", debit: "46.00", credit: "0.00" },
			{ account: "Stock In Hand", debit: "0.00", credit: "46.00" },
		]);
		const moved = await submitted(ctx.token, "Stock Entry", {
			purpose: "Material Transfer",
			postingDate: today(),
			fromWarehouseId: ctx.stores,
			toWarehouseId: ctx.goods,
			items: [{ itemId: ctx.item.id, qty: "3" }],
		});
		expect(await gl(ctx.admin.companyId, moved.name)).toEqual([]);
		expect(await stock(ctx.item.id, ctx.goods)).toEqual({ qty: "3", value: "69.00" });
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "5", value: "115.00" });

		const loose = await newItem(ctx);
		const packed = await newItem(ctx);
		await receipt(ctx, loose.id, "4", "50");
		const repack = await submitted(ctx.token, "Stock Entry", {
			purpose: "Repack",
			postingDate: today(),
			items: [
				{ itemId: loose.id, sWarehouseId: ctx.stores, qty: "4" },
				{ itemId: packed.id, tWarehouseId: ctx.stores, qty: "2" },
			],
			additionalCosts: [{ expenseAccountId: freight, amount: "20" }],
		});
		expect(repack.payload.items[1]).toMatchObject({ amount: "220", valuationRate: "110" });
		expect(await stock(packed.id, ctx.stores)).toEqual({ qty: "2", value: "220.00" });
		// What left and what arrived net out on Stock Adjustment; the additional cost is what stock gained.
		expect(await gl(ctx.admin.companyId, repack.name)).toEqual([
			{ account: "Freight and Forwarding Charges", debit: "0.00", credit: "20.00" },
			{ account: "Stock In Hand", debit: "20.00", credit: "0.00" },
		]);

		const entries = doc(ctx.token, "Stock Entry");
		const name = await entries.create();
		const refuse = async (body: object, message: RegExp) =>
			expect((await entries.save(name, { postingDate: today(), ...body }).expect(400)).body.message).toMatch(
				message,
			);
		await refuse(
			{
				purpose: "Material Transfer",
				items: [{ itemId: ctx.item.id, sWarehouseId: ctx.stores, tWarehouseId: ctx.stores, qty: "1" }],
			},
			/cannot be the same/,
		);
		await refuse(
			{ purpose: "Material Receipt", items: [{ itemId: ctx.item.id, tWarehouseId: ctx.stores, qty: "1" }] },
			/enter a Basic Rate/,
		);
		await refuse(
			{
				purpose: "Material Issue",
				items: [
					{
						itemId: ctx.item.id,
						sWarehouseId: ctx.stores,
						qty: "1",
						expenseAccountId: ctx.account("Stock In Hand"),
					},
				],
			},
			/must not be a Stock type account/,
		);
		await refuse(
			{
				purpose: "Repack",
				items: [
					{ itemId: loose.id, sWarehouseId: ctx.stores, qty: "1" },
					{ itemId: packed.id, tWarehouseId: ctx.stores, qty: "1" },
					{ itemId: ctx.item.id, tWarehouseId: ctx.stores, qty: "1" },
				],
			},
			/exactly one target row/,
		);
		await doc(ctx.token, "Stock Entry").cancel(moved.name).expect(200);
		await doc(ctx.token, "Stock Entry").cancel(issued.name).expect(200);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "10", value: "230.00" });
	});

	it("5. a reconciliation sets the stock; opening stock goes against Temporary Opening", async () => {
		const ctx = await setup();
		await receipt(ctx, ctx.item.id, "10", "50");
		const body = (extra: object = {}) => ({
			postingDate: today(),
			items: [{ itemId: ctx.item.id, warehouseId: ctx.stores, qty: "8", valuationRate: "55" }],
			...extra,
		});
		const counted = await submitted(ctx.token, "Stock Reconciliation", body());
		expect(await gl(ctx.admin.companyId, counted.name)).toEqual([
			{ account: "Stock Adjustment", debit: "60.00", credit: "0.00" },
			{ account: "Stock In Hand", debit: "0.00", credit: "60.00" },
		]);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "8", value: "440.00" });
		const reconciliations = doc(ctx.token, "Stock Reconciliation");
		const name = await reconciliations.create();
		const same = await reconciliations.save(name, body()).expect(400);
		expect(same.body.message).toBe("None of the items have any change in quantity or value.");
		const opening = await reconciliations.save(name, body({ purpose: "Opening Stock" })).expect(400);
		expect(opening.body.message).toMatch(/already has stock transactions/);
		const fresh = await newItem(ctx);
		const lossAccount = await reconciliations
			.save(name, {
				purpose: "Opening Stock",
				postingDate: today(),
				expenseAccountId: ctx.account("Stock Adjustment"),
				items: [{ itemId: fresh.id, warehouseId: ctx.stores, qty: "5", valuationRate: "10" }],
			})
			.expect(400);
		expect(lossAccount.body.message).toMatch(/must be an Asset\/Liability type account/);
		const openingStock = await submitted(ctx.token, "Stock Reconciliation", {
			purpose: "Opening Stock",
			postingDate: today(),
			items: [{ itemId: fresh.id, warehouseId: ctx.stores, qty: "5", valuationRate: "10" }],
		});
		expect(await gl(ctx.admin.companyId, openingStock.name)).toEqual([
			{ account: "Stock In Hand", debit: "50.00", credit: "0.00" },
			{ account: "Temporary Opening", debit: "0.00", credit: "50.00" },
		]);

		await doc(ctx.token, "Stock Reconciliation").cancel(counted.name).expect(200);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "10", value: "500.00" });
	});

	it("6. batches: balances per batch, expiry, and new batches made on receipt", async () => {
		const ctx = await setup();
		const batched = await newItem(ctx, { hasBatchNo: true });
		const other = await newItem(ctx, { hasBatchNo: true });
		const b1 = await master(ctx.token, "Batch", { batchId: `B1-${uniq()}`, itemId: batched.id });
		const b2 = await master(ctx.token, "Batch", { batchId: `B2-${uniq()}`, itemId: batched.id });
		await receipt(ctx, batched.id, "5", "10", { batchId: b1.id });
		await receipt(ctx, batched.id, "5", "10", { batchId: b2.id });
		await issue(ctx, batched.id, "3", { batchId: b2.id });
		const batches = (
			await http().get("/stock/batches").query({ itemId: batched.id }).set(auth(ctx.token)).expect(200)
		).body;
		expect(batches.map((row: { batch: string; qty: string }) => [row.batch, Number(row.qty)])).toEqual([
			[b1.name, 5],
			[b2.name, 2],
		]);
		const entries = doc(ctx.token, "Stock Entry");
		const over = await draft(ctx.token, "Stock Entry", {
			purpose: "Material Issue",
			postingDate: today(),
			items: [{ itemId: batched.id, sWarehouseId: ctx.stores, qty: "3", batchId: b2.id }],
		});
		expect((await entries.submit(over).expect(400)).body.message).toMatch(/has only 2/);
		const name = await entries.create();
		const save = (row: object) =>
			entries.save(name, {
				purpose: "Material Issue",
				postingDate: today(),
				items: [{ itemId: batched.id, sWarehouseId: ctx.stores, qty: "1", ...row }],
			});
		expect((await save({}).expect(400)).body.message).toMatch(/Batch No is mandatory/);
		const foreign = await master(ctx.token, "Batch", { batchId: `X-${uniq()}`, itemId: other.id });
		expect((await save({ batchId: foreign.id }).expect(400)).body.message).toMatch(/does not belong to item/);

		const expired = await master(ctx.token, "Batch", {
			batchId: `OLD-${uniq()}`,
			itemId: batched.id,
			manufacturingDate: daysAgo(10),
			expiryDate: daysAgo(1),
		});
		await receipt(ctx, batched.id, "1", "10", { batchId: expired.id });
		const stale = await draft(ctx.token, "Stock Entry", {
			purpose: "Material Issue",
			postingDate: today(),
			items: [{ itemId: batched.id, sWarehouseId: ctx.stores, qty: "1", batchId: expired.id }],
		});
		expect((await entries.submit(stale).expect(400)).body.message).toMatch(/has expired/);

		const auto = await newItem(ctx, {
			hasBatchNo: true,
			createNewBatch: true,
			batchNumberSeries: "LOT-",
			hasExpiryDate: true,
			shelfLifeInDays: 30,
		});
		const made = await receipt(ctx, auto.id, "2", "10");
		const batchId = made.payload.items[0].batchId as string;
		const batch = (await http().get(`/masters/Batch/${batchId}`).set(auth(ctx.token)).expect(200)).body;
		expect(batch.name).toMatch(/^LOT-\d{5}$/);
		expect(batch.expiryDate).toBe(daysAhead(30));
	});

	it("7. serial numbers move with the stock and come back on cancel", async () => {
		const ctx = await setup();
		const serial = await newItem(ctx, { hasSerialNo: true });
		const prefix = `SN${uniq()}`;
		const [sn1, sn2, sn3] = [1, 2, 3].map((n) => `${prefix}-${n}`);
		await submitted(ctx.token, "Purchase Receipt", {
			supplierId: ctx.supplier,
			postingDate: today(),
			items: [
				{
					itemId: serial.id,
					qty: "3",
					rate: "100",
					warehouseId: ctx.stores,
					serialNos: `${sn1}\n${sn2}\n${sn3}`,
				},
			],
		});
		const serials = await api.ids(ctx.token, "Serial No");
		const serialNo = async (name: string) =>
			(
				await http()
					.get(`/masters/Serial No/${serials(name)}`)
					.set(auth(ctx.token))
					.expect(200)
			).body;
		expect(await serialNo(sn2)).toMatchObject({ status: "Active", warehouseId: ctx.stores });
		const deliver = (serialNos: string[], qty = String(serialNos.length)) => ({
			customerId: ctx.customer,
			postingDate: today(),
			items: [{ itemId: serial.id, qty, rate: "150", warehouseId: ctx.stores, serialNos }],
		});
		const note = await submitted(ctx.token, "Delivery Note", deliver([sn2]));
		expect(await serialNo(sn2)).toMatchObject({ status: "Delivered", warehouseId: null });
		const again = await draft(ctx.token, "Delivery Note", deliver([sn2]));
		expect((await doc(ctx.token, "Delivery Note").submit(again).expect(400)).body.message).toMatch(
			new RegExp(`Serial No ${sn2} of item .* is not in Stores`),
		);
		const notes = doc(ctx.token, "Delivery Note");
		const mismatch = await notes.save(await notes.create(), deliver([sn1], "2")).expect(400);
		expect(mismatch.body.message).toMatch(/needs 2 serial numbers, 1 given/);
		const twice = await draft(ctx.token, "Purchase Receipt", {
			supplierId: ctx.supplier,
			postingDate: today(),
			items: [{ itemId: serial.id, qty: "1", rate: "100", warehouseId: ctx.stores, serialNos: [sn1] }],
		});
		expect((await doc(ctx.token, "Purchase Receipt").submit(twice).expect(400)).body.message).toMatch(
			/is already in warehouse Stores/,
		);
		await doc(ctx.token, "Delivery Note").cancel(note.name).expect(200);
		expect(await serialNo(sn2)).toMatchObject({ status: "Active", warehouseId: ctx.stores });

		const numbered = await newItem(ctx, { hasSerialNo: true, serialNoSeries: `AUTO${uniq()}-` });
		const made = await receipt(ctx, numbered.id, "2", "10");
		expect(made.payload.items[0].serialNos).toHaveLength(2);
		expect(await stock(numbered.id, ctx.stores)).toEqual({ qty: "2", value: "20.00" });
	});

	it("8. no backdating: a posting before the latest entry of its item and warehouse is refused", async () => {
		const ctx = await setup();
		await receipt(ctx, ctx.item.id, "1", "10");
		const late = await draft(ctx.token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: daysAgo(1),
			items: [{ itemId: ctx.item.id, tWarehouseId: ctx.stores, qty: "1", basicRate: "10" }],
		});
		const refused = await doc(ctx.token, "Stock Entry").submit(late).expect(400);
		expect(refused.body.message).toBe(
			`Posting date ${daysAgo(1)} is before the last stock transaction of ${ctx.item.code} in Stores on ${today()}`,
		);
		await submitted(ctx.token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: daysAgo(1),
			items: [{ itemId: ctx.item.id, tWarehouseId: ctx.goods, qty: "1", basicRate: "10" }],
		});
	});

	it("9. invoices that update stock refuse batch items and rows of a receipt", async () => {
		const ctx = await setup();
		const batched = await newItem(ctx, { hasBatchNo: true });
		const invoices = doc(ctx.token, "Purchase Invoice");
		const name = await invoices.create();
		const batch = await invoices
			.save(name, {
				supplierId: ctx.supplier,
				postingDate: today(),
				updateStock: true,
				items: [{ itemId: batched.id, qty: "1", rate: "10", warehouseId: ctx.stores }],
			})
			.expect(400);
		expect(batch.body.message).toMatch(/receive it on a Purchase Receipt instead/);
		const received = await submitted(ctx.token, "Purchase Receipt", {
			supplierId: ctx.supplier,
			postingDate: today(),
			items: [{ itemId: ctx.item.id, qty: "2", rate: "10", warehouseId: ctx.stores }],
		});
		const made = (await invoices.from("Purchase Receipt", received.name).expect(200)).body;
		const updating = await invoices.save(made.name, { ...made.payload, updateStock: true }).expect(400);
		expect(updating.body.message).toMatch(/cannot update stock/);
	});

	it("10. reports: balance, ledger, ageing and projected quantity reconcile with the ledger", async () => {
		const ctx = await setup();
		await lastYear(ctx);
		const entry = (date: string, qty: string, rate: string) =>
			submitted(ctx.token, "Stock Entry", {
				purpose: "Material Receipt",
				postingDate: date,
				items: [{ itemId: ctx.item.id, tWarehouseId: ctx.stores, qty, basicRate: rate }],
			});
		await entry(daysAgo(100), "10", "50");
		await entry(daysAgo(40), "10", "60");
		await issue(ctx, ctx.item.id, "5");
		const query = { itemId: ctx.item.id };
		const report = (path: string, extra: object = {}) =>
			http()
				.get(`/stock/${path}`)
				.query({ ...query, ...extra })
				.set(auth(ctx.token))
				.expect(200);

		const [row] = (await report("balance", { from: daysAgo(50) })).body;
		const n = (value: string) => Number(value);
		expect(
			[row.openingQty, row.openingValue, row.inQty, row.inValue, row.outQty, row.outValue].map(n),
		).toEqual([10, 500, 10, 600, 5, 250]);
		expect([n(row.balanceQty), n(row.balanceValue), n(row.valuationRate)]).toEqual([15, 850, 56.6667]);

		const ledger = (await report("ledger")).body;
		expect(ledger.map((line: Record<string, string>) => [n(line.balanceQty), n(line.balanceValue)])).toEqual([
			[10, 500],
			[20, 1100],
			[15, 850],
		]);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "15", value: "850.00" });

		const [aged] = (await report("ageing")).body;
		expect(aged).toMatchObject({
			qty: "15",
			value: "850",
			"0-30": "0",
			"31-60": "10",
			"61-90": "0",
			"90+": "5",
		});

		await approvedOrder(ctx, ctx.item.id, "7", "50");
		await submitted(ctx.token, "Sales Order", {
			customerId: ctx.customer,
			transactionDate: today(),
			deliveryDate: today(),
			items: [{ itemId: ctx.item.id, qty: "3", rate: "100", warehouseId: ctx.stores }],
		});
		const [projected] = (await report("projected")).body;
		expect(
			[projected.actualQty, projected.orderedQty, projected.reservedQty, projected.projectedQty].map(n),
		).toEqual([15, 7, 3, 19]);
	});

	// Assets: a category (with or without CWIP), a fixed asset item of it, and a location.
	async function assetSetup(ctx: Ctx, cwip: boolean) {
		const location = await master(ctx.token, "Location", {
			locationName: `Head Office ${uniq()}`,
			parentLocationId: (await api.ids(ctx.token, "Location"))("All Locations"),
		});
		const category = await master(ctx.token, "Asset Category", {
			assetCategoryName: `Computers ${uniq()}`,
			fixedAssetAccountId: ctx.account("Office Equipment"),
			enableCwipAccounting: cwip,
		});
		const item = await newItem(ctx, { isStockItem: false, isFixedAsset: true, assetCategoryId: category.id });
		return { location: location.id, category, item };
	}

	it("11. CWIP: a received asset waits in CWIP until the asset is submitted", async () => {
		const ctx = await setup();
		const assets = await assetSetup(ctx, true);
		const received = await submitted(ctx.token, "Purchase Receipt", {
			supplierId: ctx.supplier,
			postingDate: today(),
			items: [{ itemId: assets.item.id, qty: "1", rate: "50000" }],
		});
		expect(await gl(ctx.admin.companyId, received.name)).toEqual([
			{ account: "Asset Received But Not Billed", debit: "0.00", credit: "50000.00" },
			{ account: "CWIP Account", debit: "50000.00", credit: "0.00" },
		]);
		const invoice = await fromSubmitted(ctx.token, "Purchase Invoice", "Purchase Receipt", received.name);
		expect(await gl(ctx.admin.companyId, invoice.name)).toEqual([
			{ account: "Asset Received But Not Billed", debit: "50000.00", credit: "0.00" },
			{ account: "Creditors", debit: "0.00", credit: "50000.00" },
		]);
		const made = (
			await doc(ctx.token, "Asset")
				.from("Purchase Receipt", received.name, { locationId: assets.location })
				.expect(200)
		).body;
		expect(made.payload).toMatchObject({ netPurchaseAmount: "50000" });
		const asset = (await doc(ctx.token, "Asset").submit(made.name).expect(200)).body;
		expect(await gl(ctx.admin.companyId, asset.name)).toEqual([
			{ account: "CWIP Account", debit: "0.00", credit: "50000.00" },
			{ account: "Office Equipment", debit: "50000.00", credit: "0.00" },
		]);
		expect(await balance(ctx.admin.companyId, "CWIP Account")).toBe("0.00");
		expect(await balance(ctx.admin.companyId, "Asset Received But Not Billed")).toBe("0.00");
		const refused = await doc(ctx.token, "Purchase Receipt").cancel(received.name).expect(400);
		expect(refused.body.message).toMatch(/is made against it/);

		const plain = await assetSetup(ctx, false);
		const direct = await submitted(ctx.token, "Purchase Receipt", {
			supplierId: ctx.supplier,
			postingDate: today(),
			items: [{ itemId: plain.item.id, qty: "1", rate: "1000" }],
		});
		expect(await gl(ctx.admin.companyId, direct.name)).toEqual([
			{ account: "Asset Received But Not Billed", debit: "0.00", credit: "1000.00" },
			{ account: "Office Equipment", debit: "1000.00", credit: "0.00" },
		]);
	});

	it("12. asset capitalization builds a composite asset from stock, an asset and a service", async () => {
		const ctx = await setup();
		const assets = await assetSetup(ctx, false);
		await receipt(ctx, ctx.item.id, "2", "500");
		const assetBody = (extra: object) => ({
			itemId: assets.item.id,
			locationId: assets.location,
			purchaseDate: today(),
			availableForUseDate: today(),
			calculateDepreciation: false,
			...extra,
		});
		const consumed = (
			await submitted(
				ctx.token,
				"Asset",
				assetBody({
					isExistingAsset: true,
					netPurchaseAmount: "12000",
					openingAccumulatedDepreciation: "3000",
				}),
			)
		).name;
		const consumedId = (await doc(ctx.token, "Asset").get(consumed).expect(200)).body.id;
		const target = await draft(ctx.token, "Asset", assetBody({ isCompositeAsset: true }));
		const targetId = (await doc(ctx.token, "Asset").get(target).expect(200)).body.id;
		const service = await newItem(ctx, { isStockItem: false });
		const capitalization = await submitted(ctx.token, "Asset Capitalization", {
			targetAssetId: targetId,
			postingDate: today(),
			stockItems: [{ itemId: ctx.item.id, warehouseId: ctx.stores, qty: "2" }],
			assetItems: [{ assetId: consumedId }],
			serviceItems: [
				{
					itemId: service.id,
					expenseAccountId: ctx.account("Office Maintenance Expenses"),
					qty: "1",
					rate: "500",
				},
			],
		});
		expect(capitalization.payload).toMatchObject({
			stockItemsTotal: "1000",
			assetItemsTotal: "9000",
			serviceItemsTotal: "500",
			totalValue: "10500",
		});
		expect(await gl(ctx.admin.companyId, capitalization.name)).toEqual([
			{ account: "Accumulated Depreciation", debit: "3000.00", credit: "0.00" },
			{ account: "Office Equipment", debit: "10500.00", credit: "12000.00" },
			{ account: "Office Maintenance Expenses", debit: "0.00", credit: "500.00" },
			{ account: "Stock In Hand", debit: "0.00", credit: "1000.00" },
		]);
		expect(await status(ctx.token, "Asset", consumed)).toBe("Capitalized");
		const built = (await doc(ctx.token, "Asset").get(target).expect(200)).body.payload;
		expect(built).toMatchObject({ netPurchaseAmount: "10500", valueAfterDepreciation: "10500" });

		await doc(ctx.token, "Asset").submit(target).expect(200);
		const refused = await doc(ctx.token, "Asset Capitalization").cancel(capitalization.name).expect(400);
		expect(refused.body.message).toMatch(/Cancel the submitted Target Asset/);
		await doc(ctx.token, "Asset").cancel(target).expect(200);
		await doc(ctx.token, "Asset Capitalization").cancel(capitalization.name).expect(200);
		expect(await status(ctx.token, "Asset", consumed)).toBe("Submitted");
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "2", value: "1000.00" });
		expect(await balance(ctx.admin.companyId, "Office Equipment")).toBe("0.00");
	});

	it("13. a capitalized repair consumes spare parts from stock and adds their cost to the asset", async () => {
		const ctx = await setup();
		const assets = await assetSetup(ctx, false);
		await receipt(ctx, ctx.item.id, "5", "100");
		const asset = await submitted(ctx.token, "Asset", {
			itemId: assets.item.id,
			locationId: assets.location,
			purchaseDate: today(),
			availableForUseDate: today(),
			netPurchaseAmount: "5000",
			calculateDepreciation: false,
		});
		const repair = await submitted(ctx.token, "Asset Repair", {
			assetId: asset.id,
			failureDate: today(),
			repairStatus: "Completed",
			completionDate: today(),
			capitalizeRepairCost: true,
			stockItems: [{ itemId: ctx.item.id, warehouseId: ctx.stores, qty: "2" }],
		});
		expect(repair.payload).toMatchObject({ consumedItemsCost: "200" });
		expect(await gl(ctx.admin.companyId, repair.name)).toEqual([
			{ account: "Office Equipment", debit: "200.00", credit: "0.00" },
			{ account: "Stock In Hand", debit: "0.00", credit: "200.00" },
		]);
		const repaired = (await doc(ctx.token, "Asset").get(asset.name).expect(200)).body.payload;
		expect(repaired).toMatchObject({ totalAssetCost: "5200", valueAfterDepreciation: "5200" });
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "3", value: "300.00" });
		await doc(ctx.token, "Asset Repair").cancel(repair.name).expect(200);
		expect(await stock(ctx.item.id, ctx.stores)).toEqual({ qty: "5", value: "500.00" });
		const back = (await doc(ctx.token, "Asset").get(asset.name).expect(200)).body.payload;
		expect(back).toMatchObject({ totalAssetCost: "5000" });
	});

	it("14. permissions: a Stock User submits stock documents; a Sales User cannot make a delivery note", async () => {
		const ctx = await setup();
		const stockUser = (await api.invite(ctx.token, [ctx.admin.roleId("Stock User")])).token;
		await receipt({ ...ctx, token: stockUser }, ctx.item.id, "1", "10");
		const salesUser = (await api.invite(ctx.token, [ctx.admin.roleId("Sales User")])).token;
		await http().post("/documents/Delivery Note").set(auth(salesUser)).expect(403);
		await http().get("/stock/balance").set(auth(salesUser)).expect(403);
		await http().get("/stock/balance").set(auth(stockUser)).expect(200);
	});

	it("15. isolation: company B cannot see or use company A's stock", async () => {
		const a = await setup();
		const b = await setup();
		const batched = await newItem(a, { hasBatchNo: true });
		const batch = await master(a.token, "Batch", { batchId: `ISO-${uniq()}`, itemId: batched.id });
		const entry = await receipt(a, batched.id, "3", "10", { batchId: batch.id });
		const received = await submitted(a.token, "Purchase Receipt", {
			supplierId: a.supplier,
			postingDate: today(),
			items: [{ itemId: a.item.id, qty: "1", rate: "10", warehouseId: a.stores }],
		});
		await doc(b.token, "Stock Entry").get(entry.name).expect(404);
		await doc(b.token, "Purchase Receipt").get(received.name).expect(404);
		await doc(b.token, "Purchase Receipt").cancel(received.name).expect(404);
		await http().get(`/masters/Batch/${batch.id}`).set(auth(b.token)).expect(404);
		const bItem = await newItem(b, { hasBatchNo: true });
		const entries = doc(b.token, "Stock Entry");
		const foreign = await entries
			.save(await entries.create(), {
				purpose: "Material Receipt",
				postingDate: today(),
				items: [{ itemId: bItem.id, tWarehouseId: b.stores, qty: "1", basicRate: "1", batchId: batch.id }],
			})
			.expect(400);
		expect(foreign.body.message).toMatch(/does not belong to item/);
		for (const path of ["balance", "ledger", "ageing", "projected", "batches", "serial-nos"]) {
			const rows = (await http().get(`/stock/${path}`).set(auth(b.token)).expect(200)).body as {
				itemId: string;
			}[];
			expect(rows.some((row) => [batched.id, a.item.id].includes(row.itemId))).toBe(false);
		}
	});
});
