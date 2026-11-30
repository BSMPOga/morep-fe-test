import { ago, Seed } from "./client";

// Selling from quotation to payment: approvals above the limit, pricing rules, a credit note, an export sale in
// dollars, orders on hold and closed, and quotations that were lost or expired.
export async function seedSelling(s: Seed): Promise<void> {
	if (await s.hasDocuments("Quotation")) return;
	const item = (code: string) => s.id("Item", code);
	const customer = (name: string) => s.id("Customer", name);
	const stores = await s.id("Warehouse", "Stores");
	const showroom = await s.id("Warehouse", "Lagos Showroom");
	const vat = await s.id("Sales Taxes and Charges Template", "VAT 7.5%");
	// Rates come from the price list the document names, with pricing rules applied, as the form fills them.
	const standard = await s.id("Price List", "Standard Selling");
	const wholesale = await s.id("Price List", "Wholesale");
	const exportUsd = await s.id("Price List", "Export USD");

	// Eko Hotels: lamps and rugs for the lobby (their decor discount applies), delivered, invoiced and paid.
	const quotation = await s.submit("Quotation", {
		customerId: await customer("Eko Hotels & Suites"),
		sellingPriceListId: standard,
		transactionDate: ago(200),
		// Ordering checks validity against today, so the accepted quotation is still valid.
		validTill: ago(-30),
		taxesAndChargesTemplateId: vat,
		items: [
			{ itemId: await item("TR-LAMP"), qty: "6", warehouseId: stores },
			{ itemId: await item("TR-RUG"), qty: "4", warehouseId: stores },
			{ itemId: await item("SVC-DELIVERY"), qty: "1" },
		],
	});
	const hotelOrder = await s.fromSubmitted("Sales Order", "Quotation", quotation.name, {}, (payload) => ({
		...payload,
		transactionDate: ago(196),
		deliveryDate: ago(185),
	}));
	const hotelNote = await s.fromSubmitted("Delivery Note", "Sales Order", hotelOrder.name, {}, (payload) => ({
		...payload,
		postingDate: ago(186),
	}));
	const hotelInvoice = await s.fromSubmitted(
		"Sales Invoice",
		"Delivery Note",
		hotelNote.name,
		{},
		(payload) => ({
			...payload,
			postingDate: ago(185),
		}),
	);
	// Eko's bank took a transfer charge, so ₦2,500 less arrived; the difference is booked as a deduction.
	const bankCharges = await s.id("Account", "Bank Charges");
	await s.fromSubmitted("Payment Entry", "Sales Invoice", hotelInvoice.name, {}, (payload) => ({
		...payload,
		paidAmount: String(Number(payload.paidAmount) - 2500),
		deductions: [{ accountId: bankCharges, amount: "2500" }],
		postingDate: ago(160),
		referenceNo: "EKO-PAY-3381",
		referenceDate: ago(160),
	}));

	// Office chairs for the Ministry: 10 chairs take the bulk discount, and the order is over the approval limit.
	const ministryOrder = await s.draft("Sales Order", {
		customerId: await customer("Lagos State Ministry of Education"),
		sellingPriceListId: standard,
		transactionDate: ago(190),
		deliveryDate: ago(175),
		taxesAndChargesTemplateId: vat,
		items: [{ itemId: await item("FG-OFFCHAIR"), qty: "10", warehouseId: stores }],
		remarks: "Furniture for the new staff room",
	});
	await s.action("Sales Order", ministryOrder.name, "request-approval");
	const approved = await s.action("Sales Order", ministryOrder.name, "approve");
	// Serial-numbered chairs: the delivery note names the serials, so it is typed against the order's row (making it
	// from the order checks the serials before they could be filled in).
	const [row] = approved.payload.items;
	const chairs = await s.submit("Delivery Note", {
		customerId: approved.payload.customerId,
		sellingPriceListId: standard,
		taxesAndChargesTemplateId: vat,
		postingDate: ago(176),
		items: [
			{
				itemId: row.itemId,
				qty: row.qty,
				priceListRate: row.priceListRate,
				discountPercentage: row.discountPercentage,
				rate: row.rate,
				warehouseId: stores,
				salesOrderItemId: row.id,
				serialNos: Array.from({ length: 10 }, (_, n) => `CHR-${String(n + 3).padStart(4, "0")}`),
			},
		],
	});
	// Invoiced on 30-day terms and still unpaid, so it shows in the receivables ageing.
	await s.fromSubmitted("Sales Invoice", "Delivery Note", chairs.name, {}, (payload) => ({
		...payload,
		postingDate: ago(175),
	}));

	// Walk-in customer at the showroom: invoice that updates stock, paid in cash on the spot.
	const walkIn = await s.submit("Sales Invoice", {
		customerId: await customer("Adaeze Okonkwo"),
		sellingPriceListId: standard,
		postingDate: ago(182),
		updateStock: true,
		setWarehouseId: showroom,
		items: [
			{ itemId: await item("TR-LAMP"), qty: "2" },
			{ itemId: await item("TR-RUG"), qty: "1" },
		],
	});
	const cash = await s.id("Account", "Cash");
	await s.fromSubmitted("Payment Entry", "Sales Invoice", walkIn.name, {}, (payload) => ({
		...payload,
		postingDate: ago(182),
		paidToId: cash,
	}));
	// One rug came back: a credit note against the invoice returns it to stock.
	const rug = await item("TR-RUG");
	await s.fromSubmitted("Sales Invoice", "Sales Invoice", walkIn.name, {}, (payload) => ({
		...payload,
		postingDate: ago(178),
		items: payload.items
			.filter((row: { itemId: string }) => row.itemId === rug)
			.map((row: object) => ({ ...row, qty: "-1", warehouseId: showroom })),
	}));

	// Habitat Homes on a 50/50 payment schedule: invoiced, nothing paid yet (their advance comes later).
	await s.submit("Sales Invoice", {
		customerId: await customer("Habitat Homes Ltd"),
		sellingPriceListId: standard,
		postingDate: ago(170),
		updateStock: true,
		setWarehouseId: stores,
		taxesAndChargesTemplateId: vat,
		items: [
			{ itemId: await item("TR-RUG"), qty: "3" },
			{ itemId: await item("TR-LAMP"), qty: "4" },
		],
	});

	// Export to Accra in US dollars at the day's rate.
	await s.submit("Sales Invoice", {
		customerId: await customer("Accra Living Ltd"),
		sellingPriceListId: exportUsd,
		currency: "USD",
		postingDate: ago(165),
		updateStock: true,
		setWarehouseId: stores,
		items: [{ itemId: await item("TR-LAMP"), qty: "5" }],
	});

	// Kano Interiors buys at wholesale; their order is on hold until they confirm the delivery address.
	const kano = await s.submit("Sales Order", {
		customerId: await customer("Kano Interiors Co"),
		sellingPriceListId: wholesale,
		transactionDate: ago(160),
		deliveryDate: ago(130),
		items: [{ itemId: await item("TR-RUG"), qty: "2", warehouseId: stores }],
	});
	await s.action("Sales Order", kano.name, "hold");
	// A Hope Foundation order the customer cancelled after part of it was invoiced; the rest is closed.
	const hope = await s.submit("Sales Order", {
		customerId: await customer("Hope Foundation"),
		transactionDate: ago(158),
		deliveryDate: ago(150),
		items: [{ itemId: await item("SVC-DELIVERY"), qty: "4", rate: "30000" }],
	});
	await s.fromSubmitted("Sales Invoice", "Sales Order", hope.name, {}, (payload) => ({
		...payload,
		postingDate: ago(152),
		items: payload.items.map((row: object) => ({ ...row, qty: "1" })),
	}));
	await s.action("Sales Order", hope.name, "close");

	// Quotations that did not turn into orders: one expired, one still open, one draft.
	await s.submit("Quotation", {
		customerId: await customer("Kano Interiors Co"),
		sellingPriceListId: wholesale,
		transactionDate: ago(180),
		validTill: ago(165),
		items: [{ itemId: await item("FG-SOFA3"), qty: "5" }],
	});
	await s.submit("Quotation", {
		customerId: await customer("Habitat Homes Ltd"),
		sellingPriceListId: standard,
		transactionDate: ago(10),
		validTill: ago(-20),
		taxesAndChargesTemplateId: vat,
		items: [
			{ itemId: await item("FG-DINTABLE"), qty: "3" },
			{ itemId: await item("FG-COFTABLE"), qty: "3" },
		],
	});
	await s.draft("Quotation", {
		customerId: await customer("Eko Hotels & Suites"),
		sellingPriceListId: standard,
		transactionDate: ago(5),
		items: [{ itemId: await item("FG-SOFA3"), qty: "10" }],
	});
}
