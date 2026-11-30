import { ago, Seed, year } from "./client";

// Opening balances: last year's capital, a customer balance carried over and some of last year's trading (closed at
// the end of the seed), then this year's opening stock.
export async function seedOpening(s: Seed): Promise<void> {
	if (await s.hasDocuments("Stock Reconciliation")) return;
	const account = (name: string) => s.id("Account", name);
	const lastYear = (date: string) => `${year - 1}-${date}`;
	const zenith = await account("Zenith Bank Current");

	await s.submit("Journal Entry", {
		postingDate: lastYear("12-31"),
		voucherType: "Opening Entry",
		userRemark: "Opening balances: share capital paid in",
		lines: [
			{ accountId: zenith, debit: "40000000" },
			{ accountId: await account("Cash"), debit: "1500000" },
			{ accountId: await account("Capital Stock"), credit: "41500000" },
		],
	});
	await s.submit("Journal Entry", {
		postingDate: lastYear("12-31"),
		voucherType: "Opening Entry",
		userRemark: "Opening receivable: classroom desks delivered last year",
		lines: [
			{
				accountId: await account("Debtors"),
				partyType: "Customer",
				partyId: await s.id("Customer", "Lagos State Ministry of Education"),
				debit: "2400000",
			},
			{ accountId: await account("Temporary Opening"), credit: "2400000" },
		],
	});
	// Last year's results, so the Period Closing Voucher has a profit to move into equity.
	await s.submit("Journal Entry", {
		postingDate: lastYear("11-30"),
		voucherType: "Bank Entry",
		chequeNo: "TRF-88120",
		chequeDate: lastYear("11-30"),
		userRemark: "Showroom sales banked (summary)",
		lines: [
			{ accountId: zenith, debit: "6800000" },
			{ accountId: await account("Sales"), credit: "6800000" },
		],
	});
	await s.submit("Journal Entry", {
		postingDate: lastYear("12-15"),
		voucherType: "Bank Entry",
		chequeNo: "TRF-88341",
		chequeDate: lastYear("12-15"),
		userRemark: "Showroom rent, October to December",
		lines: [
			{
				accountId: await account("Office Rent"),
				debit: "1800000",
				costCenterId: await s.id("Cost Center", "Lagos Showroom"),
			},
			{ accountId: zenith, credit: "1800000" },
		],
	});

	const stores = await s.id("Warehouse", "Stores");
	const item = (code: string) => s.id("Item", code);
	await s.submit("Stock Reconciliation", {
		purpose: "Opening Stock",
		postingDate: ago(330),
		expenseAccountId: await account("Temporary Opening"),
		items: [
			{ itemId: await item("RM-TEAK"), warehouseId: stores, qty: "120", valuationRate: "38000" },
			{ itemId: await item("RM-FOAM"), warehouseId: stores, qty: "60", valuationRate: "18500" },
			{ itemId: await item("RM-FABRIC"), warehouseId: stores, qty: "400", valuationRate: "7500" },
			{ itemId: await item("RM-SCREW"), warehouseId: stores, qty: "50", valuationRate: "4200" },
			{
				itemId: await item("RM-VARNISH"),
				warehouseId: stores,
				qty: "20",
				valuationRate: "26000",
				batchId: await s.id("Batch", "VARN-2401"),
			},
			{ itemId: await item("TR-LAMP"), warehouseId: stores, qty: "30", valuationRate: "52000" },
			{ itemId: await item("TR-RUG"), warehouseId: stores, qty: "25", valuationRate: "78000" },
			{
				itemId: await item("FG-OFFCHAIR"),
				warehouseId: stores,
				qty: "12",
				valuationRate: "98000",
				serialNos: Array.from({ length: 12 }, (_, n) => `CHR-${String(n + 1).padStart(4, "0")}`),
			},
		],
	});
}
