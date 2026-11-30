import { ago, ahead, at, Doc, Seed, today } from "./client";

// Manufacturing: multi-level BOMs, work orders through job cards to finished goods, a production plan from a sales
// order, material requests, subcontracting, blanket orders, a forecast with its master production schedule, and
// workstation downtime.
export async function seedManufacturing(s: Seed): Promise<void> {
	if (await s.hasDocuments("BOM")) return;
	const item = (code: string) => s.id("Item", code);
	const warehouse = (name: string) => s.id("Warehouse", name);
	const stores = await warehouse("Stores");
	const wip = await warehouse("Work In Progress");
	const goods = await warehouse("Finished Goods");
	const [teak, screw, foam, fabric] = await Promise.all(
		["RM-TEAK", "RM-SCREW", "RM-FOAM", "RM-FABRIC"].map(item),
	);

	// ---- BOMs ----
	const tabletop = await s.submit("BOM", {
		itemId: await item("SA-TABLETOP"),
		quantity: "1",
		items: [
			{ itemId: teak, qty: "3", sourceWarehouseId: stores },
			{ itemId: screw, qty: "1" },
		],
	});
	const table = await s.submit("BOM", {
		itemId: await item("FG-DINTABLE"),
		quantity: "1",
		withOperations: true,
		routingId: await s.id("Routing", "Dining Table Routing"),
		items: [
			{ itemId: await item("SA-TABLETOP"), qty: "1", bomId: tabletop.id },
			{ itemId: teak, qty: "2", allowAlternativeItem: true },
			{ itemId: screw, qty: "1" },
		],
		scrapItems: [{ itemId: await item("SC-OFFCUT"), stockQty: "0.5", rate: "4000" }],
	});
	await s.submit("BOM", {
		itemId: await item("FG-SOFA3"),
		quantity: "1",
		withOperations: true,
		processLossPercentage: "0",
		items: [
			{ itemId: teak, qty: "2" },
			{ itemId: foam, qty: "4" },
			{ itemId: fabric, qty: "12" },
			{ itemId: screw, qty: "2" },
		],
		operations: [
			{ operationId: await s.id("Operation", "Cutting"), timeInMins: "45" },
			{ operationId: await s.id("Operation", "Upholstery"), timeInMins: "150" },
		],
	});
	const coffee = await s.submit("BOM", {
		itemId: await item("FG-COFTABLE"),
		quantity: "1",
		items: [
			{ itemId: teak, qty: "2", allowAlternativeItem: true },
			{ itemId: screw, qty: "1" },
		],
	});
	const cushion = await s.submit("BOM", {
		itemId: await item("SA-CUSHION"),
		quantity: "1",
		items: [
			{ itemId: foam, qty: "1" },
			{ itemId: fabric, qty: "2" },
		],
	});
	// A costing draft priced from the buying price list instead of valuation.
	await s.draft("BOM", {
		itemId: await item("FG-COFTABLE"),
		quantity: "1",
		isDefault: false,
		rmCostAsPer: "Price List",
		buyingPriceListId: await s.id("Price List", "Standard Buying"),
		items: [
			{ itemId: await item("RM-MAHOGANY"), qty: "2" },
			{ itemId: screw, qty: "1" },
		],
	});

	const orderBody = (itemCode: string, bomId: string, qty: string, startDaysAgo: number) =>
		item(itemCode).then((productionItemId) => ({
			productionItemId,
			bomId,
			qty,
			sourceWarehouseId: stores,
			wipWarehouseId: wip,
			fgWarehouseId: goods,
			plannedStartDate: ago(startDaysAgo),
		}));
	const jobCards = async (order: Doc) => {
		const cards = await s.get<Doc[]>("/documents/Job%20Card?limit=100");
		const mine: Doc[] = [];
		for (const card of cards) {
			const full = await s.find("Job Card", card.name);
			if (full.payload.workOrderId === order.id) mine.push(full);
		}
		return mine;
	};

	// ---- 4 dining tables, start to finish: job cards logged, materials transferred, tables made ----
	const tables = await s.submit("Work Order", await orderBody("FG-DINTABLE", table.id, "4", 135));
	let hour = 8;
	for (const card of await jobCards(tables)) {
		const minutes = Number(card.payload.forQuantity ?? 4) * 15;
		const from = `${String(hour).padStart(2, "0")}:00`;
		const to = `${String(hour).padStart(2, "0")}:${String(Math.min(minutes, 59)).padStart(2, "0")}`;
		await s.save("Job Card", card.name, {
			timeLogs: [
				{ fromTime: at(130, from), toTime: at(130, to), completedQty: card.payload.forQuantity ?? "4" },
			],
		});
		await s.submitDraft("Job Card", card.name);
		hour += 1;
	}
	await s.fromSubmitted(
		"Stock Entry",
		"Work Order",
		tables.name,
		{ purpose: "Material Transfer for Manufacture" },
		(p) => ({
			...p,
			postingDate: ago(131),
		}),
	);
	await s.fromSubmitted("Stock Entry", "Work Order", tables.name, { purpose: "Manufacture" }, (p) => ({
		...p,
		postingDate: ago(129),
	}));

	// ---- coffee tables: one order in process (materials moved), one stopped ----
	const inProcess = await s.submit("Work Order", await orderBody("FG-COFTABLE", coffee.id, "3", 125));
	await s.fromSubmitted(
		"Stock Entry",
		"Work Order",
		inProcess.name,
		{ purpose: "Material Transfer for Manufacture" },
		(p) => ({
			...p,
			postingDate: ago(124),
		}),
	);
	const stopped = await s.submit("Work Order", await orderBody("FG-COFTABLE", coffee.id, "2", 122));
	await s.action("Work Order", stopped.name, "stop");
	await s.draft("Work Order", await orderBody("FG-DINTABLE", table.id, "2", 5));

	// ---- sofas for Eko Hotels: production plan -> work orders and a material request for the shortfall ----
	const sofaOrder = await s.draft("Sales Order", {
		customerId: await s.id("Customer", "Eko Hotels & Suites"),
		transactionDate: ago(140),
		deliveryDate: ago(-20),
		items: [{ itemId: await item("FG-SOFA3"), qty: "8", rate: "1150000", warehouseId: goods }],
		remarks: "Lounge sofas, made to order",
	});
	await s.submitOrApprove("Sales Order", sofaOrder.name);
	const plan = await s.fromSubmitted("Production Plan", "Sales Order", sofaOrder.name, {}, (p) => ({
		...p,
		postingDate: ago(138),
		forWarehouseId: stores,
	}));
	await s.action("Production Plan", plan.name, "make-work-orders");
	await s.action("Production Plan", plan.name, "make-material-request").catch((error) => {
		// Enough material on hand: nothing to request.
		if (!/no raw material to request/.test(String(error))) throw error;
	});

	// ---- material requests: one bought through a purchase order, one transferred ----
	const foamRequest = await s.submit("Material Request", {
		materialRequestType: "Purchase",
		transactionDate: ago(128),
		scheduleDate: ago(118),
		items: [{ itemId: foam, qty: "50", warehouseId: stores }],
	});
	const foamOrder = await s.from(
		"Purchase Order",
		"Material Request",
		foamRequest.name,
		{
			supplierId: await s.id("Supplier", "FoamTech Nigeria"),
		},
		(p) => ({ ...p, supplierId: p.supplierId, transactionDate: ago(127), scheduleDate: ago(118) }),
	);
	await s.submitOrApprove("Purchase Order", foamOrder.name);
	await s.submit("Material Request", {
		materialRequestType: "Material Transfer",
		transactionDate: ago(126),
		items: [{ itemId: fabric, qty: "40", warehouseId: wip }],
	});

	// ---- subcontracting: Ikeja Woodworks sews cushions from our foam and fabric ----
	const atMaker = await warehouse("Ikeja Woodworks (Subcontractor)");
	const subcontract = await s.submit("Subcontracting Order", {
		supplierId: await s.id("Supplier", "Ikeja Woodworks"),
		transactionDate: ago(120),
		supplierWarehouseId: atMaker,
		items: [
			{ itemId: await item("SA-CUSHION"), bomId: cushion.id, qty: "12", rate: "3500", warehouseId: stores },
		],
		suppliedItems: [
			{ itemId: foam, sourceWarehouseId: stores },
			{ itemId: fabric, sourceWarehouseId: stores },
		],
	});
	await s.fromSubmitted("Stock Entry", "Subcontracting Order", subcontract.name, {}, (p) => ({
		...p,
		postingDate: ago(119),
	}));
	await s.fromSubmitted("Subcontracting Receipt", "Subcontracting Order", subcontract.name, {}, (p) => ({
		...p,
		postingDate: ago(112),
		items: p.items.map((row: object) => ({ ...row, qty: "8" })),
	}));

	// ---- blanket orders: lamps for Kano Interiors and a year of teak from Ogun Timber ----
	const lamps = await s.submit("Blanket Order", {
		blanketOrderType: "Selling",
		customerId: await s.id("Customer", "Kano Interiors Co"),
		fromDate: ago(118),
		toDate: ahead(60),
		items: [{ itemId: await item("TR-LAMP"), qty: "40", rate: "88000" }],
	});
	// Orders drawn on a blanket order take its rate (typed against it, with the warehouse the form asks for).
	const lamp = await item("TR-LAMP");
	const drawn = await s.draft("Sales Order", {
		customerId: await s.id("Customer", "Kano Interiors Co"),
		transactionDate: ago(115),
		deliveryDate: ago(100),
		items: [{ itemId: lamp, qty: "5", blanketOrderId: lamps.id, warehouseId: stores }],
	});
	await s.submitOrApprove("Sales Order", drawn.name);
	const timber = await s.submit("Blanket Order", {
		blanketOrderType: "Purchasing",
		supplierId: await s.id("Supplier", "Ogun Timber Mills"),
		fromDate: ago(118),
		toDate: ahead(240),
		items: [{ itemId: teak, qty: "500", rate: "36500" }],
	});
	const teakOrder = await s.draft("Purchase Order", {
		supplierId: await s.id("Supplier", "Ogun Timber Mills"),
		transactionDate: ago(114),
		scheduleDate: ago(100),
		items: [{ itemId: teak, qty: "60", blanketOrderId: timber.id, warehouseId: stores }],
	});
	await s.submitOrApprove("Purchase Order", teakOrder.name);

	// ---- planning ahead: a forecast and the master production schedule it feeds ----
	await s.submit("Sales Forecast", {
		fromDate: today(),
		toDate: ahead(90),
		warehouseId: goods,
		items: [
			{ itemId: await item("FG-DINTABLE"), deliveryDate: ahead(30), forecastQty: "6" },
			{ itemId: await item("FG-SOFA3"), deliveryDate: ahead(45), forecastQty: "4" },
			{ itemId: await item("FG-COFTABLE"), deliveryDate: ahead(60), forecastQty: "10" },
		],
	});
	await s.submit("Master Production Schedule", { fromDate: today(), toDate: ahead(90), warehouseId: goods });

	// ---- downtime: a fixed breakdown, and one still open (the station shows Off) ----
	if (await s.isEmpty("Downtime Entry")) {
		const operator = await s.id("Employee", "Kelechi Nwankwo");
		await s.createMaster("Downtime Entry", {
			workstationId: await s.id("Workstation", "Cutting Station"),
			operatorId: operator,
			fromTime: at(128, "10:00"),
			toTime: at(128, "12:30"),
			stopReason: "Machine malfunction",
			remarks: "Blade replaced",
		});
		await s.createMaster("Downtime Entry", {
			workstationId: await s.id("Workstation", "Upholstery Station"),
			operatorId: operator,
			fromTime: at(1, "14:00"),
			stopReason: "Unplanned machine maintenance",
			remarks: "Staple gun compressor leaking",
		});
	}
}
