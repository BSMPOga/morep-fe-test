import { ago, Seed } from "./client";

// Buying from request for quotation to payment, with approvals, a rejection, a foreign supplier and a debit note.
export async function seedBuying(s: Seed): Promise<void> {
	if (await s.hasDocuments("Request for Quotation")) return;
	const item = (code: string) => s.id("Item", code);
	const supplier = (name: string) => s.id("Supplier", name);
	const stores = await s.id("Warehouse", "Stores");
	const freightTemplate = await s.id("Purchase Taxes and Charges Template", "VAT 7.5% + Freight");
	const approved = async (body: object) => {
		const order = await s.draft("Purchase Order", body);
		await s.action("Purchase Order", order.name, "request-approval");
		return s.action("Purchase Order", order.name, "approve");
	};

	// Request for quotation to two timber and foam suppliers; Ogun Timber quotes and wins the order.
	const rfq = await s.submit("Request for Quotation", {
		transactionDate: ago(300),
		scheduleDate: ago(285),
		messageForSupplier: "Please quote for teak planks and foam for the Q1 production run.",
		suppliers: [
			{ supplierId: await supplier("Ogun Timber Mills") },
			{ supplierId: await supplier("FoamTech Nigeria") },
		],
		items: [
			{ itemId: await item("RM-TEAK"), qty: "80", warehouseId: stores },
			{ itemId: await item("RM-FOAM"), qty: "40", warehouseId: stores },
		],
	});
	const quote = await s.fromSubmitted(
		"Supplier Quotation",
		"Request for Quotation",
		rfq.name,
		{ supplierId: await supplier("Ogun Timber Mills") },
		(payload) => ({
			...payload,
			transactionDate: ago(297),
			validTill: ago(270),
			quotationNumber: "OTM-Q-1182",
			taxesAndChargesTemplateId: freightTemplate,
			items: payload.items.map((row: { itemId: string }, n: number) => ({
				...row,
				rate: n === 0 ? "37500" : "18000",
			})),
		}),
	);
	// A competing quotation that was never taken up, and has since expired.
	await s.submit("Supplier Quotation", {
		supplierId: await supplier("FoamTech Nigeria"),
		transactionDate: ago(296),
		validTill: ago(280),
		items: [{ itemId: await item("RM-FOAM"), qty: "40", rate: "19200" }],
	});

	const order = await s.from("Purchase Order", "Supplier Quotation", quote.name, {}, (payload) => ({
		...payload,
		transactionDate: ago(295),
		scheduleDate: ago(285),
		setWarehouseId: stores,
	}));
	await s.action("Purchase Order", order.name, "request-approval");
	await s.action("Purchase Order", order.name, "approve");
	// Delivered in two lots; the first is billed and paid.
	const firstLot = await s.fromSubmitted("Purchase Receipt", "Purchase Order", order.name, {}, (payload) => ({
		...payload,
		postingDate: ago(285),
		items: payload.items.map((row: { qty: string }) => ({ ...row, qty: String(Number(row.qty) / 2) })),
	}));
	const bill = await s.fromSubmitted(
		"Purchase Invoice",
		"Purchase Receipt",
		firstLot.name,
		{},
		(payload) => ({
			...payload,
			postingDate: ago(284),
			billNo: "OTM-INV-5521",
			billDate: ago(285),
		}),
	);
	await s.fromSubmitted("Payment Entry", "Purchase Invoice", bill.name, {}, (payload) => ({
		...payload,
		postingDate: ago(270),
		referenceNo: "ZEN-TRF-20931",
		referenceDate: ago(270),
	}));
	await s.fromSubmitted("Purchase Receipt", "Purchase Order", order.name, {}, (payload) => ({
		...payload,
		postingDate: ago(275),
	}));

	// Fabric and varnish from Aba Textiles with VAT and freight; billed straight from the order (unpaid).
	const fabric = await approved({
		supplierId: await supplier("Aba Textiles"),
		transactionDate: ago(290),
		scheduleDate: ago(280),
		taxesAndChargesTemplateId: freightTemplate,
		items: [{ itemId: await item("RM-FABRIC"), qty: "300", rate: "7400", warehouseId: stores }],
	});
	const fabricReceipt = await s.fromSubmitted(
		"Purchase Receipt",
		"Purchase Order",
		fabric.name,
		{},
		(payload) => ({
			...payload,
			postingDate: ago(280),
		}),
	);
	const fabricBill = await s.fromSubmitted(
		"Purchase Invoice",
		"Purchase Receipt",
		fabricReceipt.name,
		{},
		(payload) => ({
			...payload,
			postingDate: ago(279),
			billNo: "ABA-2291",
		}),
	);
	// 20 m arrived stained: a debit note sends it back.
	await s.fromSubmitted("Purchase Invoice", "Purchase Invoice", fabricBill.name, {}, (payload) => ({
		...payload,
		postingDate: ago(272),
		updateStock: true,
		items: payload.items.map((row: object) => ({ ...row, qty: "-20", warehouseId: stores })),
	}));

	// Imported lamps in US dollars, received on the invoice itself.
	await s.submit("Purchase Invoice", {
		supplierId: await supplier("Lumina Lighting Imports"),
		currency: "USD",
		conversionRate: "1545",
		postingDate: ago(262),
		billNo: "LLI-77310",
		updateStock: true,
		setWarehouseId: stores,
		items: [{ itemId: await item("TR-LAMP"), qty: "20", rate: "34" }],
	});
	// Freight services: a non-stock bill straight to expense.
	await s.submit("Purchase Invoice", {
		supplierId: await supplier("Swift Logistics"),
		postingDate: ago(258),
		billNo: "SWL-0912",
		items: [
			{
				itemId: await item("SVC-DELIVERY"),
				qty: "1",
				rate: "180000",
				expenseAccountId: await s.id("Account", "Freight and Forwarding Charges"),
			},
		],
	});

	// Orders at other stages: rejected by the manager, waiting for approval, and a draft.
	const varnish = await s.draft("Purchase Order", {
		supplierId: await supplier("Aba Textiles"),
		transactionDate: ago(255),
		scheduleDate: ago(240),
		remarks: "Rush order at a premium price",
		items: [{ itemId: await item("RM-VARNISH"), qty: "40", rate: "31000", warehouseId: stores }],
	});
	await s.action("Purchase Order", varnish.name, "request-approval");
	await s.action("Purchase Order", varnish.name, "reject");
	const pending = await s.draft("Purchase Order", {
		supplierId: await supplier("FoamTech Nigeria"),
		transactionDate: ago(252),
		scheduleDate: ago(230),
		items: [{ itemId: await item("RM-FOAM"), qty: "30", rate: "18500", warehouseId: stores }],
	});
	await s.action("Purchase Order", pending.name, "request-approval");
	await s.draft("Purchase Order", {
		supplierId: await supplier("Ogun Timber Mills"),
		transactionDate: ago(250),
		scheduleDate: ago(220),
		items: [{ itemId: await item("RM-MAHOGANY"), qty: "40", rate: "42000", warehouseId: stores }],
	});
	// An approved order put on hold while the supplier confirms stock.
	const held = await approved({
		supplierId: await supplier("Ogun Timber Mills"),
		transactionDate: ago(250),
		scheduleDate: ago(210),
		items: [{ itemId: await item("RM-MAHOGANY"), qty: "20", rate: "41500", warehouseId: stores }],
	});
	await s.action("Purchase Order", held.name, "hold");
}
