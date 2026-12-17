import { today } from "../buying/buying";

// The stock reports: which API route each reads, which filters it takes and which columns it shows.
export type StockReportKey = "balance" | "ledger" | "ageing" | "projected";
export interface StockReport {
	key: StockReportKey;
	title: string;
	slug: string;
	// Date filters, each with its default.
	dates: { key: "from" | "to" | "date"; label: string; initial: () => string }[];
	columns: { key: string; label: string; numeric?: boolean }[];
}

const monthStart = () => `${today().slice(0, 8)}01`;
const qty = (key: string, label: string) => ({ key, label, numeric: true });

export const STOCK_REPORTS: StockReport[] = [
	{
		key: "balance",
		title: "Stock Balance",
		slug: "stock-balance",
		dates: [
			{ key: "from", label: "From Date", initial: monthStart },
			{ key: "to", label: "To Date", initial: today },
		],
		columns: [
			{ key: "item", label: "Item" },
			{ key: "warehouse", label: "Warehouse" },
			qty("openingQty", "Opening Qty"),
			qty("openingValue", "Opening Value"),
			qty("inQty", "In Qty"),
			qty("inValue", "In Value"),
			qty("outQty", "Out Qty"),
			qty("outValue", "Out Value"),
			qty("balanceQty", "Balance Qty"),
			qty("balanceValue", "Balance Value"),
			qty("valuationRate", "Valuation Rate"),
		],
	},
	{
		key: "ledger",
		title: "Stock Ledger",
		slug: "stock-ledger",
		dates: [
			{ key: "from", label: "From Date", initial: monthStart },
			{ key: "to", label: "To Date", initial: today },
		],
		columns: [
			{ key: "postingDate", label: "Date" },
			{ key: "voucherType", label: "Voucher Type" },
			{ key: "voucherNo", label: "Voucher No" },
			{ key: "item", label: "Item" },
			{ key: "warehouse", label: "Warehouse" },
			{ key: "batch", label: "Batch" },
			qty("actualQty", "Qty"),
			qty("valuationRate", "Valuation Rate"),
			qty("stockValueDifference", "Value Change"),
			qty("balanceQty", "Balance Qty"),
			qty("balanceValue", "Balance Value"),
		],
	},
	{
		key: "ageing",
		title: "Stock Ageing",
		slug: "stock-ageing",
		dates: [{ key: "date", label: "As On Date", initial: today }],
		columns: [
			{ key: "item", label: "Item" },
			{ key: "warehouse", label: "Warehouse" },
			qty("qty", "Qty"),
			qty("value", "Value"),
			qty("averageAge", "Average Age"),
			qty("0-30", "0-30"),
			qty("31-60", "31-60"),
			qty("61-90", "61-90"),
			qty("90+", "90+"),
		],
	},
	{
		key: "projected",
		title: "Stock Projected Qty",
		slug: "stock-projected-qty",
		dates: [],
		columns: [
			{ key: "item", label: "Item" },
			{ key: "warehouse", label: "Warehouse" },
			qty("actualQty", "Actual Qty"),
			qty("orderedQty", "Ordered Qty"),
			qty("reservedQty", "Reserved Qty"),
			qty("projectedQty", "Projected Qty"),
		],
	},
];

export const stockReport = (key: string) => STOCK_REPORTS.find((report) => report.key === key);

// The report's query string: its filters that have a value.
export function reportQuery(filters: Record<string, string>) {
	const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
	const text = query.toString();
	return text ? `?${text}` : "";
}

// Numbers as the ledger keeps them (four places), shown without trailing zeros.
export const shown = (value: unknown) =>
	typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) ? String(Number(value)) : (value ?? "");
