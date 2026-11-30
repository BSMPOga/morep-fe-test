import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Stock operations: quality inspection, landed costs, putaway rules, pick lists, packing slips and shipments.
// Scenario numbers match docs/modules/stock-operations.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const daysAhead = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

describe("stock operations (e2e)", () => {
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

	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- response bodies are read loosely in tests
	type Body = Record<string, any>;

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
		return {
			admin,
			token,
			account,
			warehouse,
			uom,
			group,
			supplier: supplier.id,
			customer: customer.id,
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
		return (await docs.get(name).expect(200)).body as { id: string; name: string; payload: Body };
	}

	async function submitted(token: string, doctype: string, body: object) {
		const made = await draft(token, doctype, body);
		return (await doc(token, doctype).submit(made.name).expect(200)).body as {
			id: string;
			name: string;
			payload: Body;
		};
	}

	// A refused save or submit, and its message.
	const refused = async (request: PromiseLike<{ status: number; body: { message: string } }>) => {
		const res = await request;
		expect(res.status).toBe(400);
		return res.body.message;
	};

	const receive = (
		ctx: Ctx,
		itemId: string,
		qty: string,
		rate: string,
		warehouseId = ctx.stores,
		extra = {},
	) =>
		submitted(ctx.token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [{ itemId, tWarehouseId: warehouseId, qty, basicRate: rate, ...extra }],
		});

	const purchaseReceipt = (ctx: Ctx, items: object[], extra: object = {}) =>
		draft(ctx.token, "Purchase Receipt", { supplierId: ctx.supplier, postingDate: today(), items, ...extra });

	// A voucher's GL rows per account, checking it balances.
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

	// What the stock ledger holds of an item in a warehouse.
	const stock = async (itemId: string, warehouseId: string) => {
		const [row] = await db.query(
			`SELECT to_char(COALESCE(SUM("actualQty"), 0), 'FM999999990') AS qty,
				to_char(COALESCE(SUM("stockValueDifference"), 0), 'FM999999990.00') AS value
			 FROM stock_ledger_entries WHERE "itemId" = $1 AND "warehouseId" = $2`,
			[itemId, warehouseId],
		);
		return row as { qty: string; value: string };
	};

	const status = async (token: string, doctype: string, name: string) =>
		(await doc(token, doctype).get(name).expect(200)).body.payload.status as string;

	const salesOrder = (ctx: Ctx, itemId: string, qty: string) =>
		submitted(ctx.token, "Sales Order", {
			customerId: ctx.customer,
			transactionDate: today(),
			deliveryDate: today(),
			items: [{ itemId, qty, rate: "100", warehouseId: ctx.stores }],
		});

	it("1. a receipt of an item that needs inspection submits only with an accepted, submitted inspection", async () => {
		const ctx = await setup();
		const inspected = await newItem(ctx, { inspectionRequiredBeforePurchase: true });
		const plain = await newItem(ctx);
		const receipt = await purchaseReceipt(ctx, [
			{ itemId: inspected.id, qty: "10", rate: "50", warehouseId: ctx.stores },
			{ itemId: plain.id, qty: "1", rate: "5", warehouseId: ctx.stores },
		]);
		const receipts = doc(ctx.token, "Purchase Receipt");
		expect(await refused(receipts.submit(receipt.name))).toMatch(
			/Row #1: Quality Inspection is required for Item/,
		);

		const inspection = (extra: object = {}) => ({
			referenceType: "Purchase Receipt",
			referenceId: receipt.id,
			itemId: inspected.id,
			reportDate: today(),
			sampleSize: "5",
			...extra,
		});
		const first = await draft(ctx.token, "Quality Inspection", inspection());
		expect(first.payload).toMatchObject({ status: "Draft", result: "Accepted", inspectionType: "Incoming" });
		expect(await refused(receipts.submit(receipt.name))).toMatch(/is not submitted for the item/);

		const inspections = doc(ctx.token, "Quality Inspection");
		await inspections
			.save(first.name, inspection({ manualInspection: true, status: "Rejected" }))
			.expect(200);
		await inspections.submit(first.name).expect(200);
		expect(await status(ctx.token, "Quality Inspection", first.name)).toBe("Rejected");
		expect(await refused(receipts.submit(receipt.name))).toMatch(/was rejected for item/);
		await inspections.cancel(first.name).expect(200);

		const second = await submitted(ctx.token, "Quality Inspection", inspection());
		expect(second.payload.status).toBe("Accepted");
		await receipts.submit(receipt.name).expect(200);
		expect(await refused(inspections.cancel(second.name))).toMatch(
			new RegExp(`is used by Purchase Receipt ${receipt.name}. Cancel ${receipt.name} first`),
		);

		const again = await inspections.create();
		expect(await refused(inspections.save(again, inspection()))).toMatch(/already has a Quality Inspection/);
		expect(await refused(inspections.save(again, inspection({ itemId: plain.id })))).toMatch(
			/'Inspection Required before Purchase' is disabled/,
		);
	});

	it("2. readings take the template and set the status; manual inspections keep theirs", async () => {
		const ctx = await setup();
		const length = await master(ctx.token, "Quality Inspection Parameter", { parameter: `Length ${uniq()}` });
		const finish = await master(ctx.token, "Quality Inspection Parameter", { parameter: `Finish ${uniq()}` });
		const template = await master(ctx.token, "Quality Inspection Template", {
			templateName: `Rods ${uniq()}`,
			parameters: [
				{ parameterId: length.id, numeric: true, minValue: "5", maxValue: "10" },
				{ parameterId: finish.id, numeric: false, value: "Smooth" },
			],
		});
		const item = await newItem(ctx, {
			inspectionRequiredBeforeDelivery: true,
			qualityInspectionTemplateId: template.id,
		});
		const note = await draft(ctx.token, "Delivery Note", {
			customerId: ctx.customer,
			postingDate: today(),
			items: [{ itemId: item.id, qty: "1", rate: "10", warehouseId: ctx.stores }],
		});
		const base = {
			referenceType: "Delivery Note",
			referenceId: note.id,
			itemId: item.id,
			reportDate: today(),
			sampleSize: "2",
		};
		const made = await draft(ctx.token, "Quality Inspection", base);
		expect(made.payload.templateId).toBe(template.id);
		expect(made.payload.inspectionType).toBe("Outgoing");
		const readings = made.payload.readings as Record<string, unknown>[];
		expect(readings.map((row) => [row.parameterId, row.minValue, row.maxValue, row.value])).toEqual([
			[length.id, "5", "10", null],
			[finish.id, null, null, "Smooth"],
		]);
		const read = async (length: string, finish: string, extra: object = {}) => {
			await doc(ctx.token, "Quality Inspection")
				.save(made.name, {
					...base,
					readings: [
						{ ...readings[0], reading: length },
						{ ...readings[1], reading: finish },
					],
					...extra,
				})
				.expect(200);
			return (await doc(ctx.token, "Quality Inspection").get(made.name).expect(200)).body.payload;
		};
		const accepted = await read("6\n7", "Smooth");
		expect(accepted.result).toBe("Accepted");
		expect(accepted.readings.map((row: { status: string }) => row.status)).toEqual(["Accepted", "Accepted"]);
		expect((await read("6\n11", "Smooth")).result).toBe("Rejected");
		expect((await read("6", "Rough")).result).toBe("Rejected");
		expect((await read("6", "Smooth", { manualInspection: true, status: "Rejected" })).result).toBe(
			"Rejected",
		);
		await read("6", "Smooth", { sampleSize: "0" });
		expect(await refused(doc(ctx.token, "Quality Inspection").submit(made.name))).toBe(
			"Sample Size must be greater than zero",
		);
	});

	it("3. a landed cost goes onto the stock still on hand; the share of what was used goes to Stock Adjustment", async () => {
		const ctx = await setup();
		const item = await newItem(ctx);
		const receipt = await purchaseReceipt(ctx, [
			{ itemId: item.id, qty: "10", rate: "50", warehouseId: ctx.stores },
		]);
		await doc(ctx.token, "Purchase Receipt").submit(receipt.name).expect(200);
		await submitted(ctx.token, "Stock Entry", {
			purpose: "Material Issue",
			postingDate: today(),
			items: [{ itemId: item.id, sWarehouseId: ctx.stores, qty: "4" }],
		});
		expect(await stock(item.id, ctx.stores)).toEqual({ qty: "6", value: "300.00" });

		const vouchers = doc(ctx.token, "Landed Cost Voucher");
		const freight = ctx.account("Expenses Included In Valuation");
		const voucher = async (amount: string) => {
			const made = (await vouchers.from("Purchase Receipt", receipt.name).expect(200)).body;
			await vouchers
				.save(made.name, {
					...made.payload,
					taxes: [{ expenseAccountId: freight, description: "Freight", amount }],
				})
				.expect(200);
			return (await vouchers.submit(made.name).expect(200)).body;
		};
		const first = await voucher("100");
		expect(first.payload.items[0]).toMatchObject({
			applicableCharges: "100",
			onHandCharges: "60",
			usedCharges: "40",
		});
		expect(await gl(ctx.admin.companyId, first.name)).toEqual([
			{ account: "Expenses Included In Valuation", debit: "0.00", credit: "100.00" },
			{ account: "Stock Adjustment", debit: "40.00", credit: "0.00" },
			{ account: "Stock In Hand", debit: "60.00", credit: "0.00" },
		]);
		expect(await stock(item.id, ctx.stores)).toEqual({ qty: "6", value: "360.00" });
		expect(await refused(doc(ctx.token, "Purchase Receipt").cancel(receipt.name))).toMatch(
			new RegExp(`Landed Cost Voucher ${first.name} is submitted against it`),
		);

		// A second voucher is cancelled while its stock is untouched, which takes its value off again.
		const second = await voucher("30");
		expect(await stock(item.id, ctx.stores)).toEqual({ qty: "6", value: "378.00" });
		await vouchers.cancel(second.name).expect(200);
		expect(await stock(item.id, ctx.stores)).toEqual({ qty: "6", value: "360.00" });

		// The rest leaves at its new value; then the first voucher cannot be cancelled.
		const issue = await submitted(ctx.token, "Stock Entry", {
			purpose: "Material Issue",
			postingDate: today(),
			items: [{ itemId: item.id, sWarehouseId: ctx.stores, qty: "6" }],
		});
		expect(issue.payload.totalOutgoingValue).toBe("360");
		expect(await refused(vouchers.cancel(first.name))).toMatch(
			/part of the stock revalued by .* has been used/,
		);

		// Distribution: by quantity and by amount; manual rows must add up; no Stock account for charges.
		const a = await newItem(ctx);
		const b = await newItem(ctx);
		const two = await purchaseReceipt(ctx, [
			{ itemId: a.id, qty: "10", rate: "10", warehouseId: ctx.stores },
			{ itemId: b.id, qty: "30", rate: "30", warehouseId: ctx.stores },
		]);
		await doc(ctx.token, "Purchase Receipt").submit(two.name).expect(200);
		const split = async (distributeChargesBasedOn: string, items: object[] = [], account = freight) => {
			const name = await vouchers.create();
			const res = await vouchers.save(name, {
				postingDate: today(),
				distributeChargesBasedOn,
				receipts: [{ receiptDocumentType: "Purchase Receipt", receiptDocumentId: two.id }],
				items,
				taxes: [{ expenseAccountId: account, amount: "80" }],
			});
			return res.status === 200
				? (res.body.payload.items as { applicableCharges: string }[]).map((row) => row.applicableCharges)
				: res.body.message;
		};
		expect(await split("Qty")).toEqual(["20", "60"]);
		expect(await split("Amount")).toEqual(["8", "72"]);
		const rows = (
			await vouchers.get((await vouchers.from("Purchase Receipt", two.name).expect(200)).body.name)
		).body.payload.items as { receiptItemId: string }[];
		expect(
			await split("Distribute Manually", [
				{ receiptItemId: rows[0].receiptItemId, applicableCharges: "30" },
				{ receiptItemId: rows[1].receiptItemId, applicableCharges: "40" },
			]),
		).toMatch(/must be same as Total Taxes and Charges/);
		expect(await split("Qty", [], ctx.account("Stock In Hand"))).toMatch(
			/cannot be used for landed cost charges/,
		);
	});

	it("4. putaway rules split a receipt by priority and capacity, and refuse what they cannot hold", async () => {
		const ctx = await setup();
		const all = ctx.warehouse("All Warehouses");
		const one = await master(ctx.token, "Warehouse", {
			warehouseName: `Bay 1 ${uniq()}`,
			parentWarehouseId: all,
		});
		const two = await master(ctx.token, "Warehouse", {
			warehouseName: `Bay 2 ${uniq()}`,
			parentWarehouseId: all,
		});
		const item = await newItem(ctx);
		const rule = await master(ctx.token, "Putaway Rule", {
			itemId: item.id,
			warehouseId: one.id,
			capacity: "5",
			priority: 1,
		});
		await master(ctx.token, "Putaway Rule", {
			itemId: item.id,
			warehouseId: two.id,
			capacity: "10",
			priority: 2,
		});
		expect(rule).toMatchObject({ stockCapacity: "5", freeSpace: "5" });

		const receipt = await purchaseReceipt(
			ctx,
			[{ itemId: item.id, qty: "12", rate: "10", warehouseId: ctx.stores }],
			{ applyPutawayRule: true },
		);
		expect(
			receipt.payload.items.map((row: { warehouseId: string; qty: string }) => [row.warehouseId, row.qty]),
		).toEqual([
			[one.id, "5"],
			[two.id, "7"],
		]);
		await doc(ctx.token, "Purchase Receipt").submit(receipt.name).expect(200);
		expect(await stock(item.id, one.id)).toEqual({ qty: "5", value: "50.00" });
		expect(await stock(item.id, two.id)).toEqual({ qty: "7", value: "70.00" });

		const receipts = doc(ctx.token, "Purchase Receipt");
		const tooMany = await receipts.create();
		expect(
			await refused(
				receipts.save(tooMany, {
					supplierId: ctx.supplier,
					postingDate: today(),
					applyPutawayRule: true,
					items: [{ itemId: item.id, qty: "20", rate: "10", warehouseId: ctx.stores }],
				}),
			),
		).toBe(`Putaway rules for ${item.name} can hold only 3; 17 cannot be placed`);

		// A material receipt goes where there is room.
		const entry = await draft(ctx.token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			applyPutawayRule: true,
			items: [{ itemId: item.id, tWarehouseId: ctx.stores, qty: "2", basicRate: "10" }],
		});
		expect(entry.payload.items.map((row: { tWarehouseId: string }) => row.tWarehouseId)).toEqual([two.id]);

		const below = await http()
			.put(`/masters/Putaway Rule/${rule.id}`)
			.set(auth(ctx.token))
			.send({ capacity: "2" })
			.expect(400);
		expect(below.body.message).toMatch(/must be greater than the existing stock level of 5/);
		const duplicate = await http()
			.post("/masters/Putaway Rule")
			.set(auth(ctx.token))
			.send({ itemId: item.id, warehouseId: one.id, capacity: "9" })
			.expect(400);
		expect(duplicate.body.message).toMatch(/Putaway Rule already exists for Item/);
	});

	it("5. a pick list places a sales order across warehouses, holds the stock, and its delivery completes it", async () => {
		const ctx = await setup();
		const item = await newItem(ctx);
		await receive(ctx, item.id, "3", "10", ctx.stores);
		await receive(ctx, item.id, "5", "10", ctx.goods);
		const order = await salesOrder(ctx, item.id, "6");

		const lists = doc(ctx.token, "Pick List");
		const pick = (await lists.from("Sales Order", order.name).expect(200)).body;
		expect(
			pick.payload.items.map((row: { warehouseId: string; qty: string }) => [row.warehouseId, row.qty]),
		).toEqual([
			[ctx.stores, "3"],
			[ctx.goods, "3"],
		]);
		await lists.submit(pick.name).expect(200);
		expect(await status(ctx.token, "Pick List", pick.name)).toBe("Open");
		expect(await refused(lists.from("Sales Order", order.name))).toMatch(/has nothing left to pick/);

		// Only 2 of Finished Goods is free while the list holds 3 there.
		const held = await lists.create();
		const manual = {
			purpose: "Material Transfer",
			pickManually: true,
			items: [{ itemId: item.id, qty: "3", warehouseId: ctx.goods }],
		};
		expect(await refused(lists.save(held, manual))).toMatch(/greater than available stock 2/);

		const note = (await doc(ctx.token, "Delivery Note").from("Pick List", pick.name).expect(200)).body;
		expect(
			note.payload.items.map((row: { warehouseId: string; qty: string; pickListItemId: string }) => [
				row.warehouseId,
				row.qty,
				Boolean(row.pickListItemId),
			]),
		).toEqual([
			[ctx.stores, "3", true],
			[ctx.goods, "3", true],
		]);
		await doc(ctx.token, "Delivery Note").submit(note.name).expect(200);
		expect(await status(ctx.token, "Pick List", pick.name)).toBe("Completed");
		expect(await stock(item.id, ctx.goods)).toEqual({ qty: "2", value: "20.00" });
		expect(await refused(lists.cancel(pick.name))).toMatch(/has been delivered or transferred/);

		// The 2 left are free again; a transfer list takes them to Stores.
		await lists
			.save(held, { ...manual, items: [{ itemId: item.id, qty: "2", warehouseId: ctx.goods }] })
			.expect(200);
		await lists.submit(held).expect(200);
		const entries = doc(ctx.token, "Stock Entry");
		expect(await refused(entries.from("Pick List", held))).toMatch(/Choose the warehouse/);
		const transfer = (await entries.from("Pick List", held, { warehouseId: ctx.stores }).expect(200)).body;
		await entries.submit(transfer.name).expect(200);
		expect(await status(ctx.token, "Pick List", held)).toBe("Completed");
		expect(await stock(item.id, ctx.stores)).toEqual({ qty: "2", value: "20.00" });

		// A batch item is picked from the batch that expires first.
		const batched = await newItem(ctx, { hasBatchNo: true });
		const late = await master(ctx.token, "Batch", {
			batchId: `LATE-${uniq()}`,
			itemId: batched.id,
			expiryDate: daysAhead(100),
		});
		const soon = await master(ctx.token, "Batch", {
			batchId: `SOON-${uniq()}`,
			itemId: batched.id,
			expiryDate: daysAhead(10),
		});
		await receive(ctx, batched.id, "4", "10", ctx.stores, { batchId: late.id });
		await receive(ctx, batched.id, "4", "10", ctx.stores, { batchId: soon.id });
		const fefo = await draft(ctx.token, "Pick List", {
			purpose: "Material Transfer",
			items: [{ itemId: batched.id, qty: "2" }],
		});
		expect(fefo.payload.items.map((row: { batchId: string }) => row.batchId)).toEqual([soon.id]);
	});

	it("6. packing slips pack a draft delivery note in numbered packages; its submit needs everything packed", async () => {
		const ctx = await setup();
		const item = await newItem(ctx, { weightPerUnit: "0.5", weightUomId: ctx.uom("Kg") });
		await receive(ctx, item.id, "10", "10");
		const note = await draft(ctx.token, "Delivery Note", {
			customerId: ctx.customer,
			postingDate: today(),
			items: [{ itemId: item.id, qty: "10", rate: "20", warehouseId: ctx.stores }],
		});
		const slips = doc(ctx.token, "Packing Slip");
		const first = await submitted(ctx.token, "Packing Slip", {
			deliveryNoteId: note.id,
			fromCaseNo: 1,
			toCaseNo: 2,
			items: [{ itemId: item.id, qty: "4" }],
		});
		expect(first.payload).toMatchObject({ netWeightPkg: "2", weightUomId: ctx.uom("Kg") });
		expect(first.payload.items[0].netWeight).toBe("0.5");

		const overlapping = await slips.create();
		expect(
			await refused(
				slips.save(overlapping, {
					deliveryNoteId: note.id,
					fromCaseNo: 2,
					items: [{ itemId: item.id, qty: "1" }],
				}),
			),
		).toBe("Package No(s) already in use. Try from Package No 3");
		expect(
			await refused(
				slips.save(overlapping, { deliveryNoteId: note.id, items: [{ itemId: item.id, qty: "7" }] }),
			),
		).toMatch(/Qty cannot be greater than 6 for the Item/);
		expect(await refused(doc(ctx.token, "Delivery Note").submit(note.name))).toBe(
			"Row 1: Packed Qty must be equal to Delivery Note Item Qty.",
		);

		const rest = await submitted(ctx.token, "Packing Slip", { deliveryNoteId: note.id });
		expect(rest.payload).toMatchObject({ fromCaseNo: 3, toCaseNo: 3, netWeightPkg: "3" });
		expect(rest.payload.items[0].qty).toBe("6");
		expect(await refused(slips.save(overlapping, { deliveryNoteId: note.id }))).toMatch(/is packed/);

		await doc(ctx.token, "Delivery Note").submit(note.name).expect(200);
		expect(await refused(slips.cancel(first.name))).toMatch(/Delivery Note .* is already submitted/);
		await doc(ctx.token, "Delivery Note").cancel(note.name).expect(200);
		expect(await status(ctx.token, "Packing Slip", first.name)).toBe("Cancelled");
		expect(await status(ctx.token, "Packing Slip", rest.name)).toBe("Cancelled");
	});

	it("7. a shipment of a delivery note is booked with the carrier and tracked", async () => {
		const ctx = await setup();
		const item = await newItem(ctx);
		await receive(ctx, item.id, "5", "10");
		const note = await submitted(ctx.token, "Delivery Note", {
			customerId: ctx.customer,
			postingDate: today(),
			items: [{ itemId: item.id, qty: "5", rate: "40", warehouseId: ctx.stores }],
		});
		const shipments = doc(ctx.token, "Shipment");
		const made = (await shipments.from("Delivery Note", note.name).expect(200)).body;
		expect(made.payload).toMatchObject({ valueOfGoods: "200", deliveryToType: "Customer" });
		const body = {
			...made.payload,
			pickupAddress: "1 Dock Road",
			pickupContactName: "Dock Office",
			deliveryAddress: "2 Market Street",
			descriptionOfContent: "Widgets",
			pickupDate: daysAgo(1),
			parcels: [{ length: "30", width: "20", height: "10", weight: "0", count: 2 }],
		};
		expect(await refused(shipments.save(made.name, body))).toMatch(/must be greater than zero/);
		await shipments
			.save(made.name, {
				...body,
				parcels: [{ length: "30", width: "20", height: "10", weight: "2.5", count: 2 }],
			})
			.expect(200);
		expect(await refused(shipments.submit(made.name))).toBe("Pickup Date cannot be before this day");
		const saved = (await shipments.get(made.name).expect(200)).body.payload;
		expect(saved.totalWeight).toBe("5");
		await shipments.save(made.name, { ...saved, pickupDate: today() }).expect(200);
		await shipments.submit(made.name).expect(200);
		expect(await refused(shipments.action(made.name, "track", { trackingStatus: "Delivered" }))).toMatch(
			/Book Shipment .* first/,
		);
		const booked = (
			await shipments
				.action(made.name, "book", { carrier: "DHL", awbNumber: "AWB-1", shipmentAmount: "25" })
				.expect(200)
		).body.payload;
		expect(booked).toMatchObject({ status: "Booked", awbNumber: "AWB-1", shipmentAmount: "25" });
		const tracked = (await shipments.action(made.name, "track", { trackingStatus: "Delivered" }).expect(200))
			.body.payload;
		expect(tracked.trackingStatus).toBe("Delivered");
	});

	it("8. permissions and isolation", async () => {
		const a = await setup();
		const b = await setup();
		const item = await newItem(a);
		await receive(a, item.id, "2", "10");
		const stockUser = (await api.invite(a.token, [a.admin.roleId("Stock User")])).token;
		await submitted(stockUser, "Pick List", {
			purpose: "Material Transfer",
			items: [{ itemId: item.id, qty: "1" }],
		});
		const salesUser = (await api.invite(a.token, [a.admin.roleId("Sales User")])).token;
		await http().post("/documents/Packing Slip").set(auth(salesUser)).expect(403);

		const receipt = await purchaseReceipt(a, [
			{ itemId: item.id, qty: "1", rate: "10", warehouseId: a.stores },
		]);
		await doc(a.token, "Purchase Receipt").submit(receipt.name).expect(200);
		const voucher = (
			await doc(a.token, "Landed Cost Voucher").from("Purchase Receipt", receipt.name).expect(200)
		).body;
		await doc(b.token, "Landed Cost Voucher").get(voucher.name).expect(404);
		await http().get(`/masters/Putaway Rule`).set(auth(b.token)).expect(200);
		const theirs = await doc(b.token, "Landed Cost Voucher").create();
		expect(
			await refused(
				doc(b.token, "Landed Cost Voucher").save(theirs, {
					postingDate: today(),
					receipts: [{ receiptDocumentType: "Purchase Receipt", receiptDocumentId: receipt.id }],
				}),
			),
		).toMatch(/Purchase Receipt does not exist/);
	});
});
