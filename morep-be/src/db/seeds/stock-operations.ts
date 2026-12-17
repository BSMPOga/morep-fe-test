import { ago, Seed, today } from "./client";

// Stock operations: an inspected receipt with its landed costs, a rejected inspection, putaway, a pick list, packing
// slips and a booked, tracked shipment.
export async function seedStockOperations(s: Seed): Promise<void> {
	if (await s.hasDocuments("Quality Inspection")) return;
	const item = (code: string) => s.id("Item", code);
	const stores = await s.id("Warehouse", "Stores");
	const showroom = await s.id("Warehouse", "Lagos Showroom");
	const customer = (name: string) => s.id("Customer", name);
	const standard = await s.id("Price List", "Standard Selling");
	const cushions = await item("TR-CUSHION");
	const template = await s.id("Quality Inspection Template", "Cushion Inspection");

	// Cushions need an accepted inspection before the receipt can be submitted.
	const receipt = await s.draft("Purchase Receipt", {
		supplierId: await s.id("Supplier", "Aba Textiles"),
		postingDate: ago(100),
		items: [
			{ itemId: cushions, qty: "40", rate: "21000", warehouseId: stores },
			{ itemId: await item("TR-RUG"), qty: "30", rate: "77000", warehouseId: stores },
		],
		applyPutawayRule: true,
	});
	const inspection = await s.draft("Quality Inspection", {
		referenceType: "Purchase Receipt",
		referenceId: receipt.id,
		itemId: cushions,
		reportDate: ago(100),
		sampleSize: "5",
		inspectedBy: "Musa Ibrahim",
		templateId: template,
	});
	await s.save("Quality Inspection", inspection.name, {
		...inspection.payload,
		// The readings decide the result; the payload's own status is the document's (Draft).
		status: undefined,
		readings: inspection.payload.readings.map((row: { numeric: boolean }) => ({
			...row,
			reading: row.numeric ? "8, 9, 7.5, 8.2, 9.1" : "Match",
		})),
	});
	await s.submitDraft("Quality Inspection", inspection.name);
	const received = await s.submitDraft("Purchase Receipt", receipt.name);

	// Clearing and haulage on that receipt, spread over the goods by value.
	const haulage = await s.id("Account", "Expenses Included In Valuation");
	await s.fromSubmitted("Landed Cost Voucher", "Purchase Receipt", received.name, {}, (p) => ({
		...p,
		postingDate: ago(98),
		distributeChargesBasedOn: "Amount",
		taxes: [
			{
				expenseAccountId: haulage,
				description: "Haulage from Aba",
				amount: "120000",
			},
		],
	}));

	// A second batch of cushions failed inspection; its receipt stays a draft.
	const failed = await s.draft("Purchase Receipt", {
		supplierId: await s.id("Supplier", "Aba Textiles"),
		postingDate: ago(95),
		items: [{ itemId: cushions, qty: "20", rate: "21000", warehouseId: stores }],
	});
	await s.submit("Quality Inspection", {
		referenceType: "Purchase Receipt",
		referenceId: failed.id,
		itemId: cushions,
		reportDate: ago(95),
		sampleSize: "4",
		inspectedBy: "Musa Ibrahim",
		manualInspection: true,
		status: "Rejected",
		remarks: "Colour does not match the approved swatch",
	});

	// Hope Foundation's order is picked across stores and the showroom, then delivered from the pick list.
	const order = await s.draft("Sales Order", {
		customerId: await customer("Hope Foundation"),
		sellingPriceListId: standard,
		transactionDate: ago(92),
		deliveryDate: ago(85),
		items: [{ itemId: await item("TR-RUG"), qty: "6", warehouseId: stores }],
	});
	await s.submitOrApprove("Sales Order", order.name);
	const pick = await s.fromSubmitted("Pick List", "Sales Order", order.name);
	await s.fromSubmitted("Delivery Note", "Pick List", pick.name, {}, (p) => ({ ...p, postingDate: ago(88) }));
	// A pick list to move cushions to the showroom.
	await s.submit("Pick List", {
		purpose: "Material Transfer",
		pickManually: true,
		items: [{ itemId: cushions, qty: "10", warehouseId: stores }],
	});

	// Dining tables for Habitat Homes: packed in numbered cases, delivered and shipped by a carrier.
	const tables = await s.draft("Sales Order", {
		customerId: await customer("Habitat Homes Ltd"),
		sellingPriceListId: standard,
		transactionDate: ago(86),
		deliveryDate: ago(80),
		items: [
			{ itemId: await item("FG-DINTABLE"), qty: "2", warehouseId: await s.id("Warehouse", "Finished Goods") },
			{ itemId: await item("TR-LAMP"), qty: "2", warehouseId: showroom },
		],
	});
	await s.submitOrApprove("Sales Order", tables.name);
	const note = await s.from("Delivery Note", "Sales Order", tables.name, {}, (p) => ({
		...p,
		postingDate: ago(82),
	}));
	await s.submit("Packing Slip", {
		deliveryNoteId: note.id,
		fromCaseNo: 1,
		toCaseNo: 2,
		items: [{ itemId: await item("FG-DINTABLE"), qty: "2" }],
	});
	await s.submit("Packing Slip", { deliveryNoteId: note.id });
	const delivered = await s.submitDraft("Delivery Note", note.name);
	const shipment = await s.from("Shipment", "Delivery Note", delivered.name, {}, (p) => ({
		...p,
		pickupAddress: "Serenity Furniture, 14 Adeola Odeku Street, Victoria Island, Lagos",
		pickupContactName: "Musa Ibrahim",
		pickupContactPhone: "+234 803 555 0199",
		deliveryAddress: "Habitat Homes Show Apartment, 3 Admiralty Way, Lekki Phase 1, Lagos",
		deliveryContactName: "Site Manager",
		descriptionOfContent: "2 dining tables (4 cases) and 2 floor lamps",
		pickupDate: today(),
		parcels: [
			{ length: "200", width: "100", height: "15", weight: "48", count: 2 },
			{ length: "180", width: "40", height: "40", weight: "12", count: 2 },
		],
	}));
	await s.submitDraft("Shipment", shipment.name);
	await s.action("Shipment", shipment.name, "book", {
		carrier: "GIG Logistics",
		awbNumber: "GIG-4471902",
		shipmentAmount: "45000",
	});
	await s.action("Shipment", shipment.name, "track", { trackingStatus: "In Progress" });
}
