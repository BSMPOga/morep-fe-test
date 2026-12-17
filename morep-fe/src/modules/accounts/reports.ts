import { PARTY_TYPES, PERIODICITIES } from "../../shared";
import type { Field } from "../masters/definitions";
import { leaf, today } from "../buying/buying";

// The financial reports: the API route each reads, its filters, and how its answer becomes one table (columns, and
// rows that may be indented under a group or stand out as a total).
export type AccountsReportKey =
	| "general-ledger"
	| "trial-balance"
	| "profit-and-loss"
	| "balance-sheet"
	| "receivable"
	| "payable"
	| "bank-reconciliation-statement";

export interface AccountsReport {
	key: AccountsReportKey;
	title: string;
	slug: string;
	filters: Field[];
	initial: () => Record<string, unknown>;
}

export interface ReportColumn {
	key: string;
	label: string;
	numeric?: boolean;
}
export interface ReportRow {
	cells: Record<string, unknown>;
	indent?: number;
	strong?: boolean;
}
export interface ReportTable {
	columns: ReportColumn[];
	rows: ReportRow[];
}

const yearStart = () => `${today().slice(0, 4)}-01-01`;
const date = (key: string, label: string): Field => ({ key, label, type: "date" });
const periodicity: Field = {
	key: "periodicity",
	label: "Periodicity",
	type: "select",
	options: PERIODICITIES,
};
const amount = (key: string, label: string): ReportColumn => ({ key, label, numeric: true });

export const ACCOUNTS_REPORTS: AccountsReport[] = [
	{
		key: "general-ledger",
		title: "General Ledger",
		slug: "general-ledger",
		filters: [
			date("fromDate", "From Date"),
			date("toDate", "To Date"),
			{ key: "accountId", label: "Account", type: "link", link: "Account" },
			{ key: "partyType", label: "Party Type", type: "select", options: PARTY_TYPES },
			{ key: "partyId", label: "Party", type: "link", linkBy: "partyType" },
			{ key: "voucherNo", label: "Voucher No", type: "data" },
		],
		initial: () => ({ fromDate: yearStart(), toDate: today() }),
	},
	{
		key: "trial-balance",
		title: "Trial Balance",
		slug: "trial-balance",
		filters: [
			{ key: "fiscalYearId", label: "Fiscal Year", type: "link", link: "Fiscal Year" },
			date("fromDate", "From Date"),
			date("toDate", "To Date"),
		],
		initial: () => ({}),
	},
	{
		key: "profit-and-loss",
		title: "Profit and Loss Statement",
		slug: "profit-and-loss-statement",
		filters: [date("fromDate", "From Date"), date("toDate", "To Date"), periodicity],
		initial: () => ({ fromDate: yearStart(), toDate: today(), periodicity: "Yearly" }),
	},
	{
		key: "balance-sheet",
		title: "Balance Sheet",
		slug: "balance-sheet",
		filters: [date("fromDate", "From Date"), date("toDate", "To Date"), periodicity],
		initial: () => ({ fromDate: yearStart(), toDate: today(), periodicity: "Yearly" }),
	},
	{
		key: "receivable",
		title: "Accounts Receivable",
		slug: "accounts-receivable",
		filters: [
			date("asOf", "As On Date"),
			{ key: "partyId", label: "Customer", type: "link", link: "Customer" },
			{ key: "groupBy", label: "Summary by Customer", type: "check" },
			{ key: "basedOnPaymentTerms", label: "Based on Payment Terms", type: "check" },
		],
		initial: () => ({ asOf: today() }),
	},
	{
		key: "payable",
		title: "Accounts Payable",
		slug: "accounts-payable",
		filters: [
			date("asOf", "As On Date"),
			{ key: "partyId", label: "Supplier", type: "link", link: "Supplier", pick: leaf },
			{ key: "groupBy", label: "Summary by Supplier", type: "check" },
			{ key: "basedOnPaymentTerms", label: "Based on Payment Terms", type: "check" },
		],
		initial: () => ({ asOf: today() }),
	},
	{
		key: "bank-reconciliation-statement",
		title: "Bank Reconciliation Statement",
		slug: "bank-reconciliation-statement",
		filters: [
			{ key: "bankAccountId", label: "Bank Account", type: "link", link: "Bank Account", required: true },
			date("asOf", "As On Date"),
		],
		initial: () => ({ asOf: today() }),
	},
];

export const accountsReport = (key: string) => ACCOUNTS_REPORTS.find((report) => report.key === key);

// The query string: filters with a value; a summary check asks for one row per party.
export function accountsQuery(filters: Record<string, unknown>) {
	const entries = Object.entries(filters)
		.filter(([, value]) => value !== undefined && value !== null && value !== "" && value !== false)
		.map(([key, value]): [string, string] => [key, key === "groupBy" ? "party" : String(value)]);
	const text = new URLSearchParams(entries).toString();
	return text ? `?${text}` : "";
}

type Body = Record<string, unknown>;
type Tree = { account: string; indent: number; isGroup: boolean; values: Record<string, string> }[];
const AGEING = ["0-30", "31-60", "61-90", "91-120", "121-Above"].map((label, k) =>
	amount(`range${k + 1}`, label),
);

const treeRows = (tree: Tree, offset = 0): ReportRow[] =>
	tree.map((row) => ({
		cells: { account: row.account, ...row.values },
		indent: row.indent + offset,
		strong: row.isGroup,
	}));
const totalRow = (label: string, values: unknown): ReportRow => ({
	cells: { account: label, ...(values as Record<string, string>) },
	strong: true,
});

// Any report's answer as one table.
export function reportTable(key: AccountsReportKey, data: Body, summary = false): ReportTable {
	if (key === "bank-reconciliation-statement") {
		const line = (label: string, value: unknown): ReportRow => ({
			cells: { name: label, debit: value },
			strong: true,
		});
		return {
			columns: [
				{ key: "postingDate", label: "Posting Date" },
				{ key: "paymentDocument", label: "Payment Document" },
				{ key: "name", label: "Payment Entry" },
				{ key: "referenceNo", label: "Reference No" },
				amount("debit", "Debit"),
				amount("credit", "Credit"),
				{ key: "clearanceDate", label: "Clearance Date" },
			],
			rows: [
				line("Bank Statement balance as per General Ledger", data.balanceAsPerBooks),
				...((data.uncleared as Body[] | undefined) ?? []).map((cells) => ({ cells })),
				line("Outstanding Deposits to clear", data.outstandingDeposits),
				{ cells: { name: "Outstanding Payments to clear", credit: data.outstandingPayments }, strong: true },
				line("Calculated Bank Statement balance", data.calculatedBankBalance),
			],
		};
	}
	if (key === "general-ledger") {
		const columns = [
			{ key: "postingDate", label: "Posting Date" },
			{ key: "account", label: "Account" },
			{ key: "party", label: "Party" },
			{ key: "voucherType", label: "Voucher Type" },
			{ key: "voucherNo", label: "Voucher No" },
			amount("debit", "Debit"),
			amount("credit", "Credit"),
			amount("balance", "Balance"),
		];
		const opening = data.opening as Body;
		const closing = data.closing as Body;
		return {
			columns,
			rows: [
				{ cells: { account: "Opening", ...opening }, strong: true },
				...(data.rows as Body[]).map((cells) => ({ cells })),
				{ cells: { account: "Total", ...(data.totals as Body) }, strong: true },
				{ cells: { account: "Closing (Opening + Total)", ...closing }, strong: true },
			],
		};
	}
	if (key === "trial-balance") {
		return {
			columns: [
				{ key: "account", label: "Account" },
				amount("openingDebit", "Opening (Dr)"),
				amount("openingCredit", "Opening (Cr)"),
				amount("debit", "Debit"),
				amount("credit", "Credit"),
				amount("closingDebit", "Closing (Dr)"),
				amount("closingCredit", "Closing (Cr)"),
			],
			rows: [...treeRows(data.rows as Tree), totalRow("Total", data.totals)],
		};
	}
	if (key === "profit-and-loss" || key === "balance-sheet") {
		const periods = data.periods as { key: string; label: string }[];
		const columns: ReportColumn[] = [
			{ key: "account", label: "Account" },
			...periods.map((period) => amount(period.key, period.label)),
		];
		if (key === "profit-and-loss") {
			columns.push(amount("total", "Total"));
			return {
				columns,
				rows: [
					...treeRows(data.income as Tree),
					totalRow("Total Income (Credit)", data.totalIncome),
					...treeRows(data.expense as Tree),
					totalRow("Total Expense (Debit)", data.totalExpense),
					totalRow("Profit for the year", data.netProfit),
				],
			};
		}
		return {
			columns,
			rows: [
				...treeRows(data.assets as Tree),
				totalRow("Total Asset (Debit)", data.totalAssets),
				...treeRows(data.liabilities as Tree),
				totalRow("Total Liability (Credit)", data.totalLiabilities),
				...treeRows(data.equity as Tree),
				totalRow("Total Equity (Credit)", data.totalEquity),
				totalRow("Provisional Profit / Loss (Credit)", data.provisionalProfit),
				totalRow("Total (Credit)", data.totalLiabilitiesAndEquity),
			],
		};
	}
	const party = key === "receivable" ? "Customer" : "Supplier";
	const amounts = [
		amount("invoiced", "Invoiced Amount"),
		amount("paid", "Paid Amount"),
		amount("creditNote", key === "receivable" ? "Credit Note" : "Debit Note"),
		amount("outstanding", "Outstanding Amount"),
	];
	const columns: ReportColumn[] = summary
		? [{ key: "party", label: party }, ...amounts, ...AGEING]
		: [
				{ key: "postingDate", label: "Posting Date" },
				{ key: "party", label: party },
				{ key: "voucherType", label: "Voucher Type" },
				{ key: "voucherNo", label: "Voucher No" },
				{ key: "paymentTerm", label: "Payment Term" },
				{ key: "dueDate", label: "Due Date" },
				...amounts,
				amount("age", "Age (Days)"),
				...AGEING,
			];
	return {
		columns,
		rows: [
			...(data.rows as Body[]).map((cells) => ({ cells })),
			{ cells: { [summary ? "party" : "postingDate"]: "Total", ...(data.totals as Body) }, strong: true },
		],
	};
}
