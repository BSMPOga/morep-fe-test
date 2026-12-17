import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Manufacturing (extended): workstations, capacity planning, process loss, alternatives, phantom BOMs, separate
// consumption and actual costs, the BOM Update Tool, material requests, subcontracting, blanket orders, forecasts and
// the schedule, plant floors and downtime, and the reports. Scenario numbers match docs/modules/manufacturing-extended.md.
const today = () => new Date().toISOString().slice(0, 10);
const daysAhead = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

describe("manufacturing extended (e2e)", () => {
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

	const master = async (token: string, doctype: string, body: object) => {
		const res = await http().post(`/masters/${doctype}`).set(auth(token)).send(body);
		if (res.status !== 200) throw new Error(`${doctype}: ${res.body.message}`);
		return res.body as Body;
	};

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
		const saved = await docs.save(name, body);
		if (saved.status !== 200) throw new Error(`${doctype} save: ${saved.body.message}`);
		return saved.body as Body;
	}

	async function submitted(token: string, doctype: string, body: object) {
		const made = await draft(token, doctype, body);
		const done = await doc(token, doctype).submit(made.name);
		if (done.status !== 200) throw new Error(`${doctype} submit: ${done.body.message}`);
		return done.body as Body;
	}

	// A draft made from a source, saved with changes and submitted.
	async function fromSubmitted(
		token: string,
		doctype: string,
		source: string,
		name: string,
		change: (body: Body) => Body = (body) => body,
		options: object = {},
	) {
		const made = await doc(token, doctype).from(source, name, options);
		if (made.status !== 200) throw new Error(`${doctype} from ${source}: ${made.body.message}`);
		const saved = await doc(token, doctype).save(made.body.name, change(made.body.payload));
		if (saved.status !== 200) throw new Error(`${doctype} save: ${saved.body.message}`);
		const done = await doc(token, doctype).submit(made.body.name);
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
		const [account, warehouse, uom, group] = await Promise.all([
			api.ids(token, "Account"),
			api.ids(token, "Warehouse"),
			api.ids(token, "UOM"),
			api.ids(token, "Item Group"),
		]);
		const item = (code: string, extra: object = {}) =>
			master(token, "Item", {
				itemCode: `${code}-${uniq()}`,
				itemGroupId: group("Products"),
				stockUomId: uom("Nos"),
				...extra,
			});
		const stores = warehouse("Stores");
		const receive = (rows: { itemId: string; qty: string; rate: string }[]) =>
			submitted(token, "Stock Entry", {
				purpose: "Material Receipt",
				postingDate: today(),
				items: rows.map((row) => ({
					itemId: row.itemId,
					tWarehouseId: stores,
					qty: row.qty,
					basicRate: row.rate,
				})),
			});
		const workstation = (extra: object = {}) =>
			master(token, "Workstation", { workstationName: `WS ${uniq()}`, hourRateLabour: "60", ...extra });
		const operation = (workstationId: string, extra: object = {}) =>
			master(token, "Operation", { operationName: `Op ${uniq()}`, workstationId, ...extra });
		const bom = (body: object) => submitted(token, "BOM", { quantity: "1", ...body });
		const workOrder = (body: object) =>
			submitted(token, "Work Order", {
				qty: "1",
				wipWarehouseId: warehouse("Work In Progress"),
				fgWarehouseId: warehouse("Finished Goods"),
				sourceWarehouseId: stores,
				plannedStartDate: today(),
				...body,
			});
		return {
			admin,
			token,
			account,
			warehouse,
			uom,
			group,
			item,
			stores,
			wip: warehouse("Work In Progress"),
			fg: warehouse("Finished Goods"),
			receive,
			workstation,
			operation,
			bom,
			workOrder,
		};
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const stock = async (itemId: string, warehouseId: string) => {
		const [row] = await db.query(
			`SELECT to_char(COALESCE(SUM("actualQty"), 0), 'FM999999990') AS qty,
				to_char(COALESCE(SUM("stockValueDifference"), 0), 'FM999999990.00') AS value
			 FROM stock_ledger_entries WHERE "itemId" = $1 AND "warehouseId" = $2`,
			[itemId, warehouseId],
		);
		return row as { qty: string; value: string };
	};

	const gl = async (ctx: Ctx, voucherNo: string) =>
		db.query(
			`SELECT a.name AS account, to_char(SUM(g.debit), 'FM999999990.00') AS debit, to_char(SUM(g.credit), 'FM999999990.00') AS credit
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND g."voucherNo" = $2 AND NOT g."isReversal" GROUP BY a.name ORDER BY a.name`,
			[ctx.admin.companyId, voucherNo],
		);

	const payload = async (ctx: Ctx, doctype: string, name: string) =>
		(await doc(ctx.token, doctype).get(name).expect(200)).body.payload as Body;

	it("1. workstation types give their rates; sub-operations give an operation its time", async () => {
		const ctx = await setup();
		const type = await master(ctx.token, "Workstation Type", {
			workstationType: `Lathe ${uniq()}`,
			hourRateLabour: "40",
		});
		const station = await master(ctx.token, "Workstation", {
			workstationName: `WS ${uniq()}`,
			workstationTypeId: type.id,
		});
		expect(station.hourRate).toBe("40");
		const bad = await http()
			.post("/masters/Workstation")
			.set(auth(ctx.token))
			.send({
				workstationName: `Bad ${uniq()}`,
				workingHours: [
					{ startTime: "09:00", endTime: "12:00" },
					{ startTime: "11:00", endTime: "13:00" },
				],
			})
			.expect(400);
		expect(bad.body.message).toMatch(/overlap/);
		const cut = await ctx.operation(station.id);
		const polish = await ctx.operation(station.id);
		const finish = await ctx.operation(station.id, {
			subOperations: [
				{ operationId: cut.id, timeInMins: "10" },
				{ operationId: polish.id, timeInMins: "20" },
			],
		});
		expect(String(finish.totalOperationTime)).toBe("30");
		const raw = await ctx.item("RAW");
		const made = await ctx.item("MADE");
		const bom = await draft(ctx.token, "BOM", {
			itemId: made.id,
			quantity: "1",
			withOperations: true,
			items: [{ itemId: raw.id, qty: "1" }],
			operations: [{ operationId: finish.id, workstationId: station.id }],
		});
		expect(bom.payload.operations[0].timeInMins).toBe("30");
	});

	it("2. capacity planning fits operations into working hours, one at a time", async () => {
		const ctx = await setup();
		const station = await ctx.workstation({ workingHours: [{ startTime: "09:00", endTime: "17:00" }] });
		const op = await ctx.operation(station.id);
		const raw = await ctx.item("RAW");
		const made = await ctx.item("MADE");
		const bom = await ctx.bom({
			itemId: made.id,
			withOperations: true,
			items: [{ itemId: raw.id, qty: "1" }],
			operations: [{ operationId: op.id, timeInMins: "300" }],
		});
		const day = daysAhead(1);
		const next = daysAhead(2);
		const first = await ctx.workOrder({ productionItemId: made.id, bomId: bom.id, plannedStartDate: day });
		const second = await ctx.workOrder({ productionItemId: made.id, bomId: bom.id, plannedStartDate: day });
		const times = (order: Body) => [
			order.payload.operations[0].plannedStartTime,
			order.payload.operations[0].plannedEndTime,
		];
		expect(times(first)).toEqual([`${day}T09:00:00.000Z`, `${day}T14:00:00.000Z`]);
		expect(times(second)).toEqual([`${day}T14:00:00.000Z`, `${next}T11:00:00.000Z`]);
		const orders = doc(ctx.token, "Work Order");
		const big = await draft(ctx.token, "Work Order", {
			productionItemId: made.id,
			bomId: bom.id,
			qty: "60",
			wipWarehouseId: ctx.wip,
			fgWarehouseId: ctx.fg,
			plannedStartDate: day,
		});
		expect(await refused(orders.submit(big.name))).toMatch(
			/Unable to find the time slot in the next 30 days/,
		);
	});

	it("3. process loss lowers the finished quantity; alternatives stand in where the BOM allows", async () => {
		const ctx = await setup();
		const raw = await ctx.item("RAW");
		const alt = await ctx.item("ALT");
		const other = await ctx.item("OTHER");
		const made = await ctx.item("MADE");
		await master(ctx.token, "Item Alternative", { itemId: raw.id, alternativeItemId: alt.id });
		await ctx.receive([
			{ itemId: alt.id, qty: "10", rate: "10" },
			{ itemId: other.id, qty: "10", rate: "10" },
		]);
		const bom = await ctx.bom({
			itemId: made.id,
			processLossPercentage: "10",
			items: [{ itemId: raw.id, qty: "1", allowAlternativeItem: true }],
		});
		const order = await ctx.workOrder({ productionItemId: made.id, bomId: bom.id, qty: "10" });
		expect(order.payload.processLossQty).toBe("1");
		const swap = (itemId: string) => (body: Body) => ({
			...body,
			items: body.items.map((row: Body) =>
				row.itemId === raw.id ? { ...row, itemId, originalItemId: raw.id } : row,
			),
		});
		const entries = doc(ctx.token, "Stock Entry");
		const wrong = (await entries.from("Work Order", order.name).expect(200)).body;
		expect(await refused(entries.save(wrong.name, swap(other.id)(wrong.payload)))).toMatch(
			/is not an alternative the BOM allows/,
		);
		await fromSubmitted(ctx.token, "Stock Entry", "Work Order", order.name, swap(alt.id));
		const made9 = await fromSubmitted(ctx.token, "Stock Entry", "Work Order", order.name, swap(alt.id), {
			purpose: "Manufacture",
		});
		const finished = made9.payload.items.find((row: Body) => row.isFinishedItem);
		expect(finished.qty).toBe("9");
		expect(await stock(made.id, ctx.fg)).toEqual({ qty: "9", value: "100.00" });
		const after = await payload(ctx, "Work Order", order.name);
		expect(after.items[0]).toMatchObject({ transferredQty: "10", consumedQty: "10" });
	});

	it("4. a phantom sub-assembly is exploded through; a phantom BOM is never made itself", async () => {
		const ctx = await setup();
		const part = await ctx.item("PART");
		const sub = await ctx.item("SUB");
		const top = await ctx.item("TOP");
		const phantom = await ctx.bom({
			itemId: sub.id,
			isPhantomBom: true,
			items: [{ itemId: part.id, qty: "2" }],
		});
		const bom = await ctx.bom({ itemId: top.id, items: [{ itemId: sub.id, qty: "1" }] });
		const order = await ctx.workOrder({
			productionItemId: top.id,
			bomId: bom.id,
			qty: "3",
			useMultiLevelBom: false,
		});
		expect(order.payload.items.map((row: Body) => [row.itemId, row.requiredQty])).toEqual([[part.id, "6"]]);
		const orders = doc(ctx.token, "Work Order");
		const own = await orders.create();
		expect(
			await refused(
				orders.save(own, {
					productionItemId: sub.id,
					bomId: phantom.id,
					qty: "1",
					plannedStartDate: today(),
				}),
			),
		).toMatch(/is a phantom BOM/);
	});

	it("5. separate consumption and job card costs end up in the finished goods; a closed order takes no more", async () => {
		const ctx = await setup();
		const raw = await ctx.item("RAW");
		const made = await ctx.item("MADE");
		await ctx.receive([{ itemId: raw.id, qty: "10", rate: "10" }]);
		const station = await ctx.workstation();
		const op = await ctx.operation(station.id);
		const bom = await ctx.bom({
			itemId: made.id,
			withOperations: true,
			items: [{ itemId: raw.id, qty: "2" }],
			operations: [{ operationId: op.id, timeInMins: "30" }],
		});
		const order = await ctx.workOrder({ productionItemId: made.id, bomId: bom.id, qty: "2" });
		await fromSubmitted(ctx.token, "Stock Entry", "Work Order", order.name);
		const consumed = await fromSubmitted(
			ctx.token,
			"Stock Entry",
			"Work Order",
			order.name,
			(body) => ({ ...body, items: body.items.map((row: Body) => ({ ...row, qty: "2" })) }),
			{ purpose: "Material Consumption for Manufacture" },
		);
		expect(await gl(ctx, consumed.name)).toEqual([
			{ account: "Stock Adjustment", debit: "20.00", credit: "0.00" },
			{ account: "Stock In Hand", debit: "0.00", credit: "20.00" },
		]);
		const [card] = await db.query(
			`SELECT d.name FROM job_cards c JOIN documents d ON d.id = c.id JOIN documents w ON w.id = c."workOrderId" WHERE w.name = $1 AND w."companyId" = $2`,
			[order.name, ctx.admin.companyId],
		);
		const start = new Date(`${today()}T08:00:00Z`);
		await doc(ctx.token, "Job Card")
			.save(card.name, {
				timeLogs: [
					{
						fromTime: start.toISOString(),
						toTime: new Date(start.getTime() + 90 * 60000).toISOString(),
						completedQty: "2",
					},
				],
			})
			.expect(200);
		await doc(ctx.token, "Job Card").submit(card.name).expect(200);
		const manufacture = await fromSubmitted(ctx.token, "Stock Entry", "Work Order", order.name, undefined, {
			purpose: "Manufacture",
		});
		expect(manufacture.payload.items.find((row: Body) => row.itemId === raw.id).qty).toBe("2");
		expect(await stock(made.id, ctx.fg)).toEqual({ qty: "2", value: "130.00" });

		const second = await ctx.workOrder({ productionItemId: made.id, bomId: bom.id, qty: "1" });
		await doc(ctx.token, "Work Order").action(second.name, "close").expect(200);
		expect((await payload(ctx, "Work Order", second.name)).status).toBe("Closed");
		expect(await refused(doc(ctx.token, "Stock Entry").from("Work Order", second.name))).toMatch(
			/closed Work Order/,
		);
	});

	it("6. the BOM Update Tool replaces a sub-assembly BOM and updates costs", async () => {
		const ctx = await setup();
		const part = await ctx.item("PART");
		const sub = await ctx.item("SUB");
		const top = await ctx.item("TOP");
		await ctx.receive([{ itemId: part.id, qty: "10", rate: "10" }]);
		const one = await ctx.bom({ itemId: sub.id, items: [{ itemId: part.id, qty: "1" }] });
		const two = await ctx.bom({ itemId: sub.id, items: [{ itemId: part.id, qty: "2" }] });
		const parent = await ctx.bom({ itemId: top.id, items: [{ itemId: sub.id, qty: "1", bomId: one.id }] });
		expect(parent.payload.rawMaterialCost).toBe("10");
		await http()
			.post("/manufacturing/bom-update/replace")
			.set(auth(ctx.token))
			.send({ currentBomId: one.id, newBomId: two.id })
			.expect(200);
		const replaced = await payload(ctx, "BOM", parent.name);
		expect(replaced.items[0].bomId).toBe(two.id);
		expect(replaced.rawMaterialCost).toBe("20");
		await ctx.receive([{ itemId: part.id, qty: "10", rate: "40" }]);
		await http().post("/manufacturing/bom-update/costs").set(auth(ctx.token)).expect(200);
		expect((await payload(ctx, "BOM", parent.name)).rawMaterialCost).toBe("50");
	});

	it("7. material requests make stock entries and work orders", async () => {
		const ctx = await setup();
		const raw = await ctx.item("RAW");
		const made = await ctx.item("MADE");
		await ctx.receive([{ itemId: raw.id, qty: "10", rate: "10" }]);
		await ctx.bom({ itemId: made.id, items: [{ itemId: raw.id, qty: "1" }] });
		const transfer = await submitted(ctx.token, "Material Request", {
			materialRequestType: "Material Transfer",
			transactionDate: today(),
			items: [{ itemId: raw.id, qty: "5", warehouseId: ctx.fg }],
		});
		await fromSubmitted(ctx.token, "Stock Entry", "Material Request", transfer.name, undefined, {
			fromWarehouseId: ctx.stores,
		});
		expect((await payload(ctx, "Material Request", transfer.name)).status).toBe("Ordered");
		expect(await stock(raw.id, ctx.fg)).toEqual({ qty: "5", value: "50.00" });
		const manufacture = await submitted(ctx.token, "Material Request", {
			materialRequestType: "Manufacture",
			transactionDate: today(),
			items: [{ itemId: made.id, qty: "3", warehouseId: ctx.fg }],
		});
		const order = (await doc(ctx.token, "Work Order").from("Material Request", manufacture.name).expect(200))
			.body;
		expect(order.payload).toMatchObject({ productionItemId: made.id, qty: "3" });
	});

	it("8. a subcontractor turns supplied materials into finished goods for a service rate", async () => {
		const ctx = await setup();
		const raw = await ctx.item("RAW");
		const made = await ctx.item("MADE");
		await ctx.receive([{ itemId: raw.id, qty: "20", rate: "10" }]);
		await ctx.bom({ itemId: made.id, items: [{ itemId: raw.id, qty: "2" }] });
		const supplier = await master(ctx.token, "Supplier", { supplierName: `Maker ${uniq()}` });
		const at = await master(ctx.token, "Warehouse", {
			warehouseName: `At Maker ${uniq()}`,
			parentWarehouseId: ctx.warehouse("All Warehouses"),
		});
		const order = await submitted(ctx.token, "Subcontracting Order", {
			supplierId: supplier.id,
			transactionDate: today(),
			supplierWarehouseId: at.id,
			items: [{ itemId: made.id, qty: "10", rate: "5", warehouseId: ctx.stores }],
			suppliedItems: [{ itemId: raw.id, sourceWarehouseId: ctx.stores }],
		});
		expect(order.payload.suppliedItems[0].requiredQty).toBe("20");
		await fromSubmitted(ctx.token, "Stock Entry", "Subcontracting Order", order.name);
		expect(await stock(raw.id, at.id)).toEqual({ qty: "20", value: "200.00" });
		const receipt = await fromSubmitted(
			ctx.token,
			"Subcontracting Receipt",
			"Subcontracting Order",
			order.name,
			(body) => ({
				...body,
				items: body.items.map((row: Body) => ({ ...row, qty: "6" })),
			}),
		);
		expect(receipt.payload.items[0]).toMatchObject({
			amount: "150",
			rmCostPerQty: "20",
			serviceCostPerQty: "5",
		});
		expect(await stock(made.id, ctx.stores)).toEqual({ qty: "6", value: "150.00" });
		expect(await gl(ctx, receipt.name)).toEqual([
			{ account: "Expenses Included In Valuation", debit: "0.00", credit: "30.00" },
			{ account: "Stock In Hand", debit: "30.00", credit: "0.00" },
		]);
		expect((await payload(ctx, "Subcontracting Order", order.name)).status).toBe("Partially Received");
		const receipts = doc(ctx.token, "Subcontracting Receipt");
		const more = await receipts.create();
		expect(
			await refused(
				receipts.save(more, {
					subcontractingOrderId: order.id,
					postingDate: today(),
					items: [{ orderItemId: order.payload.items[0].id, qty: "5" }],
				}),
			),
		).toMatch(/only 4 is left to receive/);
		await receipts.cancel(receipt.name).expect(200);
		expect(await stock(raw.id, at.id)).toEqual({ qty: "20", value: "200.00" });
	});

	it("9. a blanket order gives its rate and caps what orders draw on it", async () => {
		const ctx = await setup();
		const thing = await ctx.item("THING");
		const customer = await master(ctx.token, "Customer", { customerName: `Customer ${uniq()}` });
		const blanket = await submitted(ctx.token, "Blanket Order", {
			blanketOrderType: "Selling",
			customerId: customer.id,
			fromDate: today(),
			toDate: daysAhead(30),
			items: [{ itemId: thing.id, qty: "100", rate: "9" }],
		});
		const order = (qty: string) => ({
			customerId: customer.id,
			transactionDate: today(),
			deliveryDate: today(),
			items: [{ itemId: thing.id, qty, blanketOrderId: blanket.id, warehouseId: ctx.stores }],
		});
		const first = await submitted(ctx.token, "Sales Order", order("20"));
		expect(first.payload.items[0].rate).toBe("9");
		expect((await payload(ctx, "Blanket Order", blanket.name)).items[0].orderedQty).toBe("20");
		const orders = doc(ctx.token, "Sales Order");
		const second = await draft(ctx.token, "Sales Order", order("90"));
		expect(await refused(orders.submit(second.name))).toMatch(/cannot be more than 100 on Blanket Order/);
		const res = await orders.from("Blanket Order", blanket.name, { warehouseId: ctx.stores });
		if (res.status !== 200) throw new Error(res.body.message);
		const made = res.body;
		expect(made.payload.items[0]).toMatchObject({ qty: "80", rate: "9" });
	});

	it("10. the master production schedule plans the larger of orders and forecasts", async () => {
		const ctx = await setup();
		const raw = await ctx.item("RAW");
		const made = await ctx.item("MADE");
		await ctx.bom({ itemId: made.id, items: [{ itemId: raw.id, qty: "1" }] });
		const customer = await master(ctx.token, "Customer", { customerName: `Customer ${uniq()}` });
		const date = daysAhead(5);
		await submitted(ctx.token, "Sales Forecast", {
			fromDate: today(),
			toDate: daysAhead(30),
			items: [{ itemId: made.id, deliveryDate: date, forecastQty: "30" }],
		});
		const sell = (qty: string) =>
			submitted(ctx.token, "Sales Order", {
				customerId: customer.id,
				transactionDate: today(),
				deliveryDate: date,
				items: [{ itemId: made.id, qty, rate: "1", warehouseId: ctx.stores }],
			});
		await sell("20");
		const schedule = await draft(ctx.token, "Master Production Schedule", {
			fromDate: today(),
			toDate: daysAhead(30),
		});
		expect(
			schedule.payload.items.map((row: Body) => [row.salesOrderQty, row.forecastQty, row.plannedQty]),
		).toEqual([["20", "30", "30"]]);
		await sell("30");
		await doc(ctx.token, "Master Production Schedule")
			.save(schedule.name, { fromDate: today(), toDate: daysAhead(30) })
			.expect(200);
		await doc(ctx.token, "Master Production Schedule").submit(schedule.name).expect(200);
		const plan = (
			await doc(ctx.token, "Production Plan").from("Master Production Schedule", schedule.name).expect(200)
		).body;
		expect(plan.payload.items[0]).toMatchObject({ itemId: made.id, plannedQty: "50" });
	});

	it("11. an open downtime turns the workstation Off on its plant floor", async () => {
		const ctx = await setup();
		const floor = await master(ctx.token, "Plant Floor", { floorName: `Floor ${uniq()}` });
		const station = await ctx.workstation({ plantFloorId: floor.id });
		const hourAgo = new Date(Date.now() - 3600000).toISOString();
		await master(ctx.token, "Downtime Entry", {
			workstationId: station.id,
			fromTime: hourAgo,
			stopReason: "Electricity down",
		});
		const shown = (await http().get(`/masters/Plant Floor/${floor.id}`).set(auth(ctx.token)).expect(200))
			.body;
		expect(shown.workstations).toEqual([
			{ workstationId: station.id, workstation: station.name, status: "Off" },
		]);
		const overlap = await http()
			.post("/masters/Downtime Entry")
			.set(auth(ctx.token))
			.send({ workstationId: station.id, fromTime: new Date(Date.now() - 1800000).toISOString() })
			.expect(400);
		expect(overlap.body.message).toMatch(/Downtime overlaps/);
		const analysis = (
			await http()
				.get(`/manufacturing/reports/downtime-analysis?fromDate=${today()}`)
				.set(auth(ctx.token))
				.expect(200)
		).body as Body[];
		expect(analysis[0].entries).toBe(1);
		expect(Number(analysis[0].minutes)).toBeGreaterThanOrEqual(59);
	});

	it("12. the reports read the work; another company sees none of it", async () => {
		const a = await setup();
		const b = await setup();
		const part = await a.item("PART");
		const sub = await a.item("SUB");
		const top = await a.item("TOP");
		await a.receive([{ itemId: part.id, qty: "7", rate: "10" }]);
		const subBom = await a.bom({ itemId: sub.id, items: [{ itemId: part.id, qty: "2" }] });
		const bom = await a.bom({ itemId: top.id, items: [{ itemId: sub.id, qty: "1", bomId: subBom.id }] });
		const report = async (name: string, query = "") =>
			(await http().get(`/manufacturing/reports/${name}${query}`).set(auth(a.token)).expect(200)).body;
		const stockReport = await report("bom-stock-report", `?bomId=${subBom.id}`);
		expect(stockReport).toMatchObject({ buildable: 3 });
		expect(
			(await report("bom-explorer", `?bomId=${bom.id}`)).map((row: Body) => [row.level, row.qty]),
		).toEqual([
			[0, "1"],
			[1, "2"],
		]);
		const order = await a.workOrder({ productionItemId: sub.id, bomId: subBom.id, qty: "2" });
		await fromSubmitted(a.token, "Stock Entry", "Work Order", order.name);
		await fromSubmitted(a.token, "Stock Entry", "Work Order", order.name, undefined, {
			purpose: "Manufacture",
		});
		const summary = (await report("work-order-summary")) as Body[];
		expect(summary.find((row) => row.workOrder === order.name)).toMatchObject({
			status: "Completed",
			producedQty: "2",
		});
		const analytics = (await report("production-analytics")) as Body[];
		expect(analytics).toEqual([{ item: sub.name, month: today().slice(0, 7), qty: "2" }]);
		expect(await report("job-card-summary")).toEqual([]);
		const blanket = await draft(a.token, "Blanket Order", {
			blanketOrderType: "Selling",
			customerId: (await master(a.token, "Customer", { customerName: `C ${uniq()}` })).id,
			fromDate: today(),
			toDate: today(),
			items: [{ itemId: top.id, qty: "1", rate: "1" }],
		});
		await doc(b.token, "Blanket Order").get(blanket.name).expect(404);
		await http().get(`/manufacturing/reports/bom-explorer?bomId=${bom.id}`).set(auth(b.token)).expect(400);
	});
});
