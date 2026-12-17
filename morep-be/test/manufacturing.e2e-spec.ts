import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Manufacturing: workstations and routings, BOM costing and recursion, work orders with their stock entries and job
// cards, production plans and material requests ordered by purchase orders. Scenario numbers match
// docs/modules/manufacturing.md.
const today = () => new Date().toISOString().slice(0, 10);

describe("manufacturing (e2e)", () => {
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
	const n = (value: unknown) => Number(value);

	const master = async (token: string, doctype: string, body: object) =>
		(await http().post(`/masters/${doctype}`).set(auth(token)).send(body).expect(200)).body as {
			id: string;
			name: string;
			[key: string]: unknown;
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
		await docs.save(name, body).expect(200);
		return name;
	}

	async function submitted(token: string, doctype: string, body: object) {
		const name = await draft(token, doctype, body);
		return (await doc(token, doctype).submit(name).expect(200)).body;
	}

	// A draft made from a source document (with options), saved with changes and submitted.
	async function fromSubmitted(
		token: string,
		doctype: string,
		source: string,
		name: string,
		options: object = {},
		change: (body: Record<string, unknown>) => object = (body) => body,
	) {
		const made = (await doc(token, doctype).from(source, name, options).expect(200)).body;
		await doc(token, doctype).save(made.name, change(made.payload)).expect(200);
		return (await doc(token, doctype).submit(made.name).expect(200)).body;
	}

	// A company with a table's parts in stock: 8 legs at 25 and 2 tops at 100, an assembly workstation at 60 an hour,
	// and the table's BOM (4 legs, 1 top, 30 minutes of assembly, 1 offcut of scrap at 5).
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
		const [leg, top, table, offcut, board] = [
			await item("LEG"),
			await item("TOP"),
			await item("TABLE"),
			await item("OFFCUT"),
			await item("BOARD"),
		];
		const stores = warehouse("Stores");
		await submitted(token, "Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [
				{ itemId: leg.id, tWarehouseId: stores, qty: "8", basicRate: "25" },
				{ itemId: top.id, tWarehouseId: stores, qty: "2", basicRate: "100" },
			],
		});
		const workstation = await master(token, "Workstation", {
			workstationName: `Bench ${uniq()}`,
			hourRateElectricity: "10",
			hourRateLabour: "50",
		});
		const operation = await master(token, "Operation", {
			operationName: `Assembly ${uniq()}`,
			workstationId: workstation.id,
		});
		const bomBody = (extra: object = {}) => ({
			itemId: table.id,
			quantity: "1",
			withOperations: true,
			items: [
				{ itemId: leg.id, qty: "4" },
				{ itemId: top.id, qty: "1" },
			],
			operations: [{ operationId: operation.id, timeInMins: "30" }],
			scrapItems: [{ itemId: offcut.id, stockQty: "1", rate: "5" }],
			...extra,
		});
		const bom = await submitted(token, "BOM", bomBody());
		return {
			admin,
			token,
			account,
			warehouse,
			uom,
			group,
			item,
			leg,
			top,
			table,
			offcut,
			board,
			stores,
			wip: warehouse("Work In Progress"),
			goods: warehouse("Finished Goods"),
			workstation,
			operation,
			bomBody,
			bom,
		};
	}
	type Ctx = Awaited<ReturnType<typeof setup>>;

	const orderBody = (ctx: Ctx, extra: object = {}) => ({
		productionItemId: ctx.table.id,
		bomId: ctx.bom.id,
		qty: "2",
		sourceWarehouseId: ctx.stores,
		wipWarehouseId: ctx.wip,
		fgWarehouseId: ctx.goods,
		plannedStartDate: today(),
		...extra,
	});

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

	const stock = async (itemId: string, warehouseId: string) => {
		const [row] = await db.query(
			`SELECT COALESCE(SUM("actualQty"), 0)::float AS qty, COALESCE(SUM("stockValueDifference"), 0)::float AS value
			 FROM stock_ledger_entries WHERE "itemId" = $1 AND "warehouseId" = $2`,
			[itemId, warehouseId],
		);
		return row as { qty: number; value: number };
	};

	const payload = async (token: string, doctype: string, name: string) =>
		(await doc(token, doctype).get(name).expect(200)).body.payload;

	const jobCardsOf = async (workOrderId: string) =>
		(await db.query(
			`SELECT d.name, d.docstatus FROM job_cards c JOIN documents d ON d.id = c.id WHERE c."workOrderId" = $1`,
			[workOrderId],
		)) as { name: string; docstatus: number }[];

	it("1. a workstation's hour rate is the sum of its parts; a routing needs operation times", async () => {
		const ctx = await setup();
		expect(n(ctx.workstation.hourRate)).toBe(60);
		const refused = await http()
			.post("/masters/Routing")
			.set(auth(ctx.token))
			.send({ routingName: `R ${uniq()}`, operations: [{ operationId: ctx.operation.id, timeInMins: "0" }] })
			.expect(400);
		expect(refused.body.message).toMatch(/Operation time should be greater than 0/);
		const routing = await master(ctx.token, "Routing", {
			routingName: `R ${uniq()}`,
			operations: [{ operationId: ctx.operation.id, timeInMins: "15" }],
		});
		// A BOM with operations and none typed takes the routing's.
		const routed = await submitted(ctx.token, "BOM", ctx.bomBody({ operations: [], routingId: routing.id }));
		expect(routed.payload.operations[0]).toMatchObject({ workstationId: ctx.workstation.id });
		expect(n(routed.payload.operatingCost)).toBe(15);
	});

	it("2. BOM costing, sub-assemblies, recursion and the default BOM", async () => {
		const ctx = await setup();
		expect(
			[
				ctx.bom.payload.rawMaterialCost,
				ctx.bom.payload.operatingCost,
				ctx.bom.payload.scrapMaterialCost,
				ctx.bom.payload.totalCost,
			].map(n),
		).toEqual([200, 30, 5, 225]);
		expect(ctx.bom.payload.status).toBe("Default");

		const buying = (await api.ids(ctx.token, "Price List"))("Standard Buying");
		await master(ctx.token, "Item Price", { itemId: ctx.leg.id, priceListId: buying, rate: "30" });
		const priced = await draft(
			ctx.token,
			"BOM",
			ctx.bomBody({ rmCostAsPer: "Price List", buyingPriceListId: buying, isDefault: false }),
		);
		expect(n((await payload(ctx.token, "BOM", priced)).items[0].rate)).toBe(30);

		// A top made of 2 boards at 40 (typed): its BOM costs 80, which the table takes for the top.
		const topBom = await submitted(ctx.token, "BOM", {
			itemId: ctx.top.id,
			quantity: "1",
			rmCostAsPer: "Manual",
			items: [{ itemId: ctx.board.id, qty: "2", rate: "40" }],
		});
		const nested = await submitted(
			ctx.token,
			"BOM",
			ctx.bomBody({
				items: [
					{ itemId: ctx.leg.id, qty: "4" },
					{ itemId: ctx.top.id, qty: "1", bomId: topBom.id },
				],
			}),
		);
		expect(n(nested.payload.items[1].rate)).toBe(80);
		expect(n(nested.payload.rawMaterialCost)).toBe(180);
		// Only one default BOM per item.
		expect((await payload(ctx.token, "BOM", ctx.bom.name)).status).toBe("Submitted");

		const boms = doc(ctx.token, "BOM");
		const name = await boms.create();
		const refuse = async (body: object, message: RegExp) =>
			expect((await boms.save(name, body).expect(400)).body.message).toMatch(message);
		await refuse(ctx.bomBody({ items: [{ itemId: ctx.table.id, qty: "1" }] }), /BOM recursion/);
		await refuse(
			ctx.bomBody({ items: [{ itemId: ctx.leg.id, qty: "1", bomId: topBom.id }] }),
			/does not belong to Item/,
		);
		await refuse(
			{ itemId: ctx.top.id, quantity: "1", items: [{ itemId: ctx.table.id, qty: "1", bomId: nested.id }] },
			/BOM recursion/,
		);
		await refuse(ctx.bomBody({ items: [] }), /Raw Materials cannot be blank/);

		await submitted(ctx.token, "Work Order", orderBody(ctx, { bomId: nested.id }));
		const used = await doc(ctx.token, "BOM").cancel(nested.name).expect(400);
		expect(used.body.message).toMatch(/Work Order .* uses it/);
		const child = await doc(ctx.token, "BOM").cancel(topBom.name).expect(400);
		expect(child.body.message).toMatch(/linked with other BOMs/);
	});

	it("3. a work order scales its BOM, makes job cards, and can be stopped and resumed", async () => {
		const ctx = await setup();
		const topBom = await submitted(ctx.token, "BOM", {
			itemId: ctx.top.id,
			quantity: "1",
			rmCostAsPer: "Manual",
			items: [{ itemId: ctx.board.id, qty: "2", rate: "40" }],
		});
		const nested = await submitted(
			ctx.token,
			"BOM",
			ctx.bomBody({
				isDefault: false,
				items: [
					{ itemId: ctx.leg.id, qty: "4" },
					{ itemId: ctx.top.id, qty: "1", bomId: topBom.id },
				],
			}),
		);
		const exploded = await draft(ctx.token, "Work Order", orderBody(ctx, { bomId: nested.id, qty: "3" }));
		const items = (await payload(ctx.token, "Work Order", exploded)).items.map(
			(row: { itemId: string; requiredQty: string }) => [row.itemId, n(row.requiredQty)],
		);
		expect(items).toEqual([
			[ctx.leg.id, 12],
			[ctx.board.id, 6],
		]);
		const single = await draft(
			ctx.token,
			"Work Order",
			orderBody(ctx, { bomId: nested.id, qty: "3", useMultiLevelBom: false }),
		);
		expect((await payload(ctx.token, "Work Order", single)).items[1]).toMatchObject({ itemId: ctx.top.id });

		const orders = doc(ctx.token, "Work Order");
		const noWip = await draft(ctx.token, "Work Order", orderBody(ctx, { wipWarehouseId: null }));
		expect((await orders.submit(noWip).expect(400)).body.message).toBe(
			"Work-in-Progress Warehouse is required before Submit",
		);
		const order = await submitted(ctx.token, "Work Order", orderBody(ctx));
		expect(order.payload).toMatchObject({ status: "Not Started" });
		expect(order.payload.operations[0]).toMatchObject({ timeInMins: "60", plannedOperatingCost: "60" });
		expect(await jobCardsOf(order.id)).toHaveLength(1);

		await orders.action(order.name, "stop").expect(200);
		expect((await payload(ctx.token, "Work Order", order.name)).status).toBe("Stopped");
		const refused = await doc(ctx.token, "Stock Entry")
			.from("Work Order", order.name, { purpose: "Material Transfer for Manufacture" })
			.expect(400);
		expect(refused.body.message).toMatch(/stopped Work Order/);
		expect((await orders.cancel(order.name).expect(400)).body.message).toMatch(/Unstop it first/);
		await orders.action(order.name, "resume").expect(200);
		await orders.cancel(order.name).expect(200);
		expect((await jobCardsOf(order.id))[0].docstatus).toBe(2);
	});

	it("4. transfer and manufacture: the finished goods carry the materials and the operating cost", async () => {
		const ctx = await setup();
		const order = await submitted(ctx.token, "Work Order", orderBody(ctx));
		const transfer = await fromSubmitted(ctx.token, "Stock Entry", "Work Order", order.name, {
			purpose: "Material Transfer for Manufacture",
		});
		expect(await gl(ctx.admin.companyId, transfer.name)).toEqual([]);
		expect(await stock(ctx.leg.id, ctx.wip)).toEqual({ qty: 8, value: 200 });
		const transferred = await payload(ctx.token, "Work Order", order.name);
		expect(transferred).toMatchObject({ status: "In Process", materialTransferredForManufacturing: "2" });

		const entries = doc(ctx.token, "Stock Entry");
		// The draft is checked as it is made: more than ordered is refused straight away.
		const tooMany = await entries
			.from("Work Order", order.name, { purpose: "Manufacture", qty: "3" })
			.expect(400);
		expect(tooMany.body.message).toMatch(/Cannot produce more than the Work Order quantity/);

		const made = await fromSubmitted(ctx.token, "Stock Entry", "Work Order", order.name, {
			purpose: "Manufacture",
		});
		const finished = made.payload.items.find((row: { isFinishedItem: boolean }) => row.isFinishedItem);
		expect(n(finished.amount)).toBe(450);
		expect(n(finished.valuationRate)).toBe(225);
		expect(await stock(ctx.table.id, ctx.goods)).toEqual({ qty: 2, value: 450 });
		expect(await stock(ctx.offcut.id, ctx.goods)).toEqual({ qty: 2, value: 10 });
		expect(await stock(ctx.leg.id, ctx.wip)).toEqual({ qty: 0, value: 0 });
		expect(await gl(ctx.admin.companyId, made.name)).toEqual([
			{ account: "Expenses Included In Valuation", debit: "0.00", credit: "60.00" },
			{ account: "Stock In Hand", debit: "60.00", credit: "0.00" },
		]);
		const done = await payload(ctx.token, "Work Order", order.name);
		expect(done).toMatchObject({ status: "Completed", producedQty: "2" });
		expect(done.items.map((row: { consumedQty: string }) => n(row.consumedQty))).toEqual([8, 2]);

		await doc(ctx.token, "Stock Entry").cancel(made.name).expect(200);
		expect(await stock(ctx.table.id, ctx.goods)).toEqual({ qty: 0, value: 0 });
		expect(await payload(ctx.token, "Work Order", order.name)).toMatchObject({
			status: "In Process",
			producedQty: "0",
		});
	});

	it("5. a job card logs time on its operation; overlap, and an incomplete card, are refused", async () => {
		const ctx = await setup();
		const order = await submitted(ctx.token, "Work Order", orderBody(ctx));
		const other = await submitted(ctx.token, "Work Order", orderBody(ctx, { qty: "1" }));
		const [card] = await jobCardsOf(order.id);
		const [otherCard] = await jobCardsOf(other.id);
		const cards = doc(ctx.token, "Job Card");
		const log = (from: string, to: string, qty: string) => ({
			fromTime: `${today()}T${from}`,
			toTime: `${today()}T${to}`,
			completedQty: qty,
		});
		const saved = (await cards.save(card.name, { timeLogs: [log("09:00", "09:30", "1")] }).expect(200)).body;
		expect(saved.payload).toMatchObject({ status: "Work In Progress", totalTimeInMins: "30" });
		const clash = await cards.save(otherCard.name, { timeLogs: [log("09:15", "09:45", "1")] }).expect(400);
		expect(clash.body.message).toMatch(/overlaps with Job Card/);
		const short = await cards.submit(card.name).expect(400);
		expect(short.body.message).toBe("Total Completed Qty (1) must be equal to the Qty to Manufacture (2).");
		await cards
			.save(card.name, { timeLogs: [log("09:00", "09:30", "1"), log("10:00", "10:20", "1")] })
			.expect(200);
		await cards.submit(card.name).expect(200);
		const operation = (await payload(ctx.token, "Work Order", order.name)).operations[0];
		expect([n(operation.completedQty), n(operation.actualTimeInMins)]).toEqual([2, 50]);
		await cards.cancel(card.name).expect(200);
		const back = (await payload(ctx.token, "Work Order", order.name)).operations[0];
		expect([n(back.completedQty), n(back.actualTimeInMins)]).toEqual([0, 0]);
	});

	it("6. a production plan from a sales order makes work orders and a material request for shortages", async () => {
		const ctx = await setup();
		const customer = await master(ctx.token, "Customer", { customerName: `Customer ${uniq()}` });
		const order = await submitted(ctx.token, "Sales Order", {
			customerId: customer.id,
			transactionDate: today(),
			deliveryDate: today(),
			items: [{ itemId: ctx.table.id, qty: "3", rate: "500", warehouseId: ctx.goods }],
		});
		const plan = await fromSubmitted(ctx.token, "Production Plan", "Sales Order", order.name, {}, (body) => ({
			...body,
			forWarehouseId: ctx.stores,
		}));
		const shortages = plan.payload.materialItems.map(
			(row: { itemId: string; requiredQty: string; projectedQty: string; quantity: string }) => [
				row.itemId,
				n(row.requiredQty),
				n(row.projectedQty),
				n(row.quantity),
			],
		);
		expect(shortages).toEqual([
			[ctx.leg.id, 12, 8, 4],
			[ctx.top.id, 3, 2, 1],
		]);
		const plans = doc(ctx.token, "Production Plan");
		const made = (await plans.action(plan.name, "make-work-orders").expect(200)).body;
		expect(made.result.workOrders).toHaveLength(1);
		const workOrder = await payload(ctx.token, "Work Order", made.result.workOrders[0]);
		expect(workOrder).toMatchObject({ qty: "3", fgWarehouseId: ctx.goods });
		await plans.action(plan.name, "make-work-orders").expect(400);
		const requested = (await plans.action(plan.name, "make-material-request").expect(200)).body;
		const request = await payload(ctx.token, "Material Request", requested.result.materialRequest);
		expect(request.items.map((row: { itemId: string; qty: string }) => [row.itemId, n(row.qty)])).toEqual([
			[ctx.leg.id, 4],
			[ctx.top.id, 1],
		]);
		await plans.action(plan.name, "make-material-request").expect(400);
		expect((await payload(ctx.token, "Production Plan", plan.name)).status).toBe("In Process");
		expect((await plans.cancel(plan.name).expect(400)).body.message).toMatch(
			/Work Order .* is made against it/,
		);
	});

	it("7. purchase orders order material requests, never beyond what was requested", async () => {
		const ctx = await setup();
		const supplier = await master(ctx.token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		const request = await submitted(ctx.token, "Material Request", {
			materialRequestType: "Purchase",
			transactionDate: today(),
			items: [{ itemId: ctx.leg.id, qty: "10", warehouseId: ctx.stores }],
		});
		expect(request.payload.status).toBe("Pending");
		const orders = doc(ctx.token, "Purchase Order");
		const approve = async (qty: string) => {
			const made = (
				await orders.from("Material Request", request.name, { supplierId: supplier.id }).expect(200)
			).body;
			await orders
				.save(made.name, {
					...made.payload,
					items: made.payload.items.map((row: object) => ({ ...row, qty, rate: "25" })),
				})
				.expect(200);
			await orders.action(made.name, "workflow", { action: "Request Approval" }).expect(200);
			return { name: made.name, approved: orders.action(made.name, "workflow", { action: "Approve" }) };
		};
		const first = await approve("6");
		await first.approved.expect(200);
		const partial = await payload(ctx.token, "Material Request", request.name);
		expect(partial).toMatchObject({ status: "Partially Ordered", perOrdered: "60" });
		expect(n(partial.items[0].orderedQty)).toBe(6);
		const second = await approve("5");
		expect((await second.approved.expect(400)).body.message).toMatch(/cannot order more than requested/);
		const refused = await doc(ctx.token, "Material Request").cancel(request.name).expect(400);
		expect(refused.body.message).toMatch(/Purchase Order .* is made against it/);
		await orders.cancel(first.name).expect(200);
		expect(await payload(ctx.token, "Material Request", request.name)).toMatchObject({
			status: "Pending",
			perOrdered: "0",
		});
	});

	it("8. permissions: manufacturing users make work orders and their stock entries; buyers order requests", async () => {
		const ctx = await setup();
		const maker = (await api.invite(ctx.token, [ctx.admin.roleId("Manufacturing User")])).token;
		const order = await submitted(maker, "Work Order", orderBody(ctx));
		await fromSubmitted(maker, "Stock Entry", "Work Order", order.name, {
			purpose: "Material Transfer for Manufacture",
		});
		const request = await submitted(ctx.token, "Material Request", {
			transactionDate: today(),
			items: [{ itemId: ctx.leg.id, qty: "2", warehouseId: ctx.stores }],
		});
		const buyer = (await api.invite(ctx.token, [ctx.admin.roleId("Purchase User")])).token;
		await doc(buyer, "Material Request").get(request.name).expect(200);
		const supplier = await master(ctx.token, "Supplier", { supplierName: `Supplier ${uniq()}` });
		await doc(buyer, "Purchase Order")
			.from("Material Request", request.name, { supplierId: supplier.id })
			.expect(200);
		const keeper = (await api.invite(ctx.token, [ctx.admin.roleId("Stock User")])).token;
		await http().post("/documents/BOM").set(auth(keeper)).expect(403);
	});

	it("9. isolation: company B cannot see or use company A's BOMs, work orders, requests or workstations", async () => {
		const a = await setup();
		const b = await setup();
		const order = await submitted(a.token, "Work Order", orderBody(a));
		const request = await submitted(a.token, "Material Request", {
			transactionDate: today(),
			items: [{ itemId: a.leg.id, qty: "2", warehouseId: a.stores }],
		});
		// Naming series are per company: A's second BOM has a name B never used.
		const second = await submitted(a.token, "BOM", a.bomBody({ isDefault: false }));
		await doc(b.token, "BOM").get(second.name).expect(404);
		await doc(b.token, "Work Order").get(order.name).expect(404);
		await doc(b.token, "Work Order").action(order.name, "stop").expect(404);
		await doc(b.token, "Material Request").get(request.name).expect(404);
		await http().get(`/masters/Workstation/${a.workstation.id}`).set(auth(b.token)).expect(404);
		const boms = doc(b.token, "BOM");
		const foreignOperation = await boms
			.save(
				await boms.create(),
				b.bomBody({ operations: [{ operationId: a.operation.id, timeInMins: "5" }] }),
			)
			.expect(400);
		expect(foreignOperation.body.message).toMatch(/Operation does not exist/);
		const orders = doc(b.token, "Work Order");
		const foreignBom = await orders
			.save(await orders.create(), orderBody(b, { bomId: a.bom.id }))
			.expect(400);
		expect(foreignBom.body.message).toBe("BOM does not exist");
	});
});
