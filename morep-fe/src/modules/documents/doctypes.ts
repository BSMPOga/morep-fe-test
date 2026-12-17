import ExpenseClaimActions from "../projects/ExpenseClaimActions.vue";
import BankingActions from "../accounts/BankingActions.vue";
import type { Component } from "vue";
import type { Resource } from "../../shared";
import type { Field } from "../masters/definitions";
import ReconciliationActions from "../accounts/ReconciliationActions.vue";
import AssetActions from "../assets/AssetActions.vue";
import ManufacturingActions from "../manufacturing/ManufacturingActions.vue";
import ProjectActions from "../projects/ProjectActions.vue";
import StockOperationsActions from "../stock-operations/StockOperationsActions.vue";
import TransactionActions from "../transactions/TransactionActions.vue";
import TransactionForm from "../transactions/TransactionForm.vue";

// Each doctype says which module owns it (for permissions), where its pages live, and which form edits its body.
// A new doctype is added here when its module is built.
export interface DoctypeDefinition {
	doctype: string;
	label: string;
	module: Resource;
	path: string;
	icon: string;
	description: string;
	form: Component;
	// The form draws its own sections (the buying forms); otherwise the page wraps it in one.
	ownSections?: boolean;
	// Extra header buttons, given the document; they emit `changed` with the updated document, or `error`.
	actions?: Component;
	// False when another action submits it (a purchase order is submitted by its approval).
	submit?: boolean;
	// List columns beyond ID and status.
	listColumns?: { key: string; label: string }[];
	// A custom DocType's fields: its body is these fields, checked by the API alone.
	fields?: Field[];
}

// A buying or selling document: the shared form and actions, and its party, date and total in the list.
const transaction = (
	party: "supplier" | "customer",
	doctype: string,
	path: string,
	icon: string,
	description: string,
	module: Resource,
	extra: Partial<DoctypeDefinition> = {},
): DoctypeDefinition => ({
	doctype,
	label: doctype,
	module,
	path,
	icon,
	description,
	form: TransactionForm,
	ownSections: true,
	actions: TransactionActions,
	listColumns: [
		{ key: party, label: party === "supplier" ? "Supplier" : "Customer" },
		{ key: "date", label: "Date" },
		{ key: "grandTotal", label: "Grand Total" },
	],
	...extra,
});

export const DOCTYPES: DoctypeDefinition[] = [
	{
		doctype: "Journal Entry",
		label: "Journal Entry",
		module: "accounts",
		path: "/desk/journal-entry",
		icon: "lucide-book-open",
		description: "Double-entry postings to your accounts, with parties and the invoices they settle.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "voucherType", label: "Entry Type" },
			{ key: "postingDate", label: "Posting Date" },
			{ key: "amount", label: "Total Debit" },
		],
	},
	{
		doctype: "Payment Entry",
		label: "Payment Entry",
		module: "accounts",
		path: "/desk/payment-entry",
		icon: "lucide-banknote",
		description: "Money received from customers, paid to suppliers, or moved between bank and cash accounts.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "voucherType", label: "Payment Type" },
			{ key: "party", label: "Party" },
			{ key: "postingDate", label: "Posting Date" },
			{ key: "amount", label: "Paid Amount" },
		],
	},
	{
		doctype: "Payment Reconciliation",
		label: "Payment Reconciliation",
		module: "accounts",
		path: "/desk/payment-reconciliation",
		icon: "lucide-link",
		description: "Match a party's unallocated payments and credit notes to their open invoices.",
		form: TransactionForm,
		ownSections: true,
		actions: ReconciliationActions,
		listColumns: [
			{ key: "party", label: "Party" },
			{ key: "postingDate", label: "Posting Date" },
		],
	},
	{
		doctype: "Bank Transaction",
		label: "Bank Transaction",
		module: "accounts",
		path: "/desk/bank-transaction",
		icon: "lucide-landmark",
		description: "A line of a bank statement, matched with the payments and journals that moved the money.",
		form: TransactionForm,
		ownSections: true,
		actions: BankingActions,
		listColumns: [
			{ key: "date", label: "Date" },
			{ key: "deposit", label: "Deposit" },
			{ key: "withdrawal", label: "Withdrawal" },
			{ key: "unallocatedAmount", label: "Unallocated Amount" },
		],
	},
	{
		doctype: "Period Closing Voucher",
		label: "Period Closing Voucher",
		module: "accounts",
		path: "/desk/period-closing-voucher",
		icon: "lucide-lock",
		description: "Close a fiscal year: its profit or loss moves into equity and its books are closed.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [{ key: "postingDate", label: "Period End Date" }],
	},
	{
		doctype: "Stock Entry",
		label: "Stock Entry",
		module: "stock",
		path: "/desk/stock-entry",
		icon: "lucide-package-plus",
		description: "Receive, issue, transfer and repack stock.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "purpose", label: "Purpose" },
			{ key: "date", label: "Posting Date" },
		],
	},
	{
		doctype: "Stock Reconciliation",
		label: "Stock Reconciliation",
		module: "stock",
		path: "/desk/stock-reconciliation",
		icon: "lucide-clipboard-pen",
		description: "Set the counted quantity and value of items, or enter opening stock.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "purpose", label: "Purpose" },
			{ key: "date", label: "Posting Date" },
		],
	},
	{
		doctype: "Quality Inspection",
		label: "Quality Inspection",
		module: "stock",
		path: "/desk/quality-inspection",
		icon: "lucide-clipboard-check",
		description: "Readings of an item on a receipt, delivery or stock entry, accepted or rejected.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "referenceType", label: "Reference Type" },
			{ key: "date", label: "Report Date" },
		],
	},
	{
		doctype: "Landed Cost Voucher",
		label: "Landed Cost Voucher",
		module: "stock",
		path: "/desk/landed-cost-voucher",
		icon: "lucide-ship",
		description: "Freight, duty and other charges added to the value of received stock.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "date", label: "Posting Date" },
			{ key: "amount", label: "Total Charges" },
		],
	},
	{
		doctype: "Pick List",
		label: "Pick List",
		module: "stock",
		path: "/desk/pick-list",
		icon: "lucide-list-checks",
		description: "Where to pick stock for sales orders or a transfer, held until it is delivered.",
		form: TransactionForm,
		ownSections: true,
		actions: StockOperationsActions,
		listColumns: [{ key: "purpose", label: "Purpose" }],
	},
	{
		doctype: "Packing Slip",
		label: "Packing Slip",
		module: "stock",
		path: "/desk/packing-slip",
		icon: "lucide-package-open",
		description: "What goes into which numbered packages of a delivery note, and what they weigh.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [{ key: "deliveryNote", label: "Delivery Note" }],
	},
	{
		doctype: "Shipment",
		label: "Shipment",
		module: "stock",
		path: "/desk/shipment",
		icon: "lucide-truck",
		description: "Parcels of delivery notes picked up, booked with a carrier and tracked.",
		form: TransactionForm,
		ownSections: true,
		actions: StockOperationsActions,
		listColumns: [
			{ key: "date", label: "Pickup Date" },
			{ key: "awbNumber", label: "AWB Number" },
		],
	},
	transaction(
		"supplier",
		"Purchase Receipt",
		"/desk/purchase-receipt",
		"lucide-package-check",
		"Goods received from suppliers into your warehouses.",
		"stock",
	),
	transaction(
		"customer",
		"Delivery Note",
		"/desk/delivery-note",
		"lucide-truck",
		"Goods delivered to customers from your warehouses.",
		"stock",
	),
	transaction(
		"supplier",
		"Request for Quotation",
		"/desk/request-for-quotation",
		"lucide-mail-question",
		"Ask several suppliers to quote for the same items.",
		"buying",
		{ listColumns: [{ key: "date", label: "Date" }] },
	),
	transaction(
		"supplier",
		"Supplier Quotation",
		"/desk/supplier-quotation",
		"lucide-file-text",
		"A supplier's prices for items you may buy.",
		"buying",
	),
	transaction(
		"supplier",
		"Purchase Order",
		"/desk/purchase-order",
		"lucide-shopping-cart",
		"Orders to suppliers. Each needs a Purchase Manager's approval.",
		"buying",
		{
			submit: false,
		},
	),
	transaction(
		"supplier",
		"Purchase Invoice",
		"/desk/purchase-invoice",
		"lucide-receipt",
		"Suppliers' bills. Submitting one posts it to the ledger.",
		"accounts",
	),
	transaction(
		"customer",
		"Quotation",
		"/desk/quotation",
		"lucide-file-signature",
		"Offers of items and prices to customers.",
		"selling",
	),
	transaction(
		"customer",
		"Sales Order",
		"/desk/sales-order",
		"lucide-clipboard-list",
		"Customers' orders. Your preferences decide whether they need a manager's approval.",
		"selling",
	),
	transaction(
		"customer",
		"Sales Invoice",
		"/desk/sales-invoice",
		"lucide-receipt-text",
		"Bills to customers. Submitting one posts it to the ledger.",
		"accounts",
	),
	{
		doctype: "Asset",
		label: "Asset",
		module: "assets",
		path: "/desk/asset",
		icon: "lucide-laptop",
		description: "What the company owns and depreciates. Submitting one puts it on the register.",
		form: TransactionForm,
		ownSections: true,
		actions: AssetActions,
		listColumns: [
			{ key: "assetName", label: "Asset Name" },
			{ key: "location", label: "Location" },
			{ key: "valueAfterDepreciation", label: "Value After Depreciation" },
		],
	},
	{
		doctype: "Asset Movement",
		label: "Asset Movement",
		module: "assets",
		path: "/desk/asset-movement",
		icon: "lucide-move",
		description: "Assets moved between locations, issued to employees, or received back.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "purpose", label: "Purpose" },
			{ key: "date", label: "Date" },
		],
	},
	{
		doctype: "Asset Repair",
		label: "Asset Repair",
		module: "assets",
		path: "/desk/asset-repair",
		icon: "lucide-wrench",
		description: "Repairs of assets, and their cost when it adds to an asset's value.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "assetName", label: "Asset" },
			{ key: "date", label: "Failure Date" },
		],
	},
	{
		doctype: "Asset Maintenance Log",
		label: "Asset Maintenance Log",
		module: "assets",
		path: "/desk/asset-maintenance-log",
		icon: "lucide-clipboard-check",
		description: "Each due maintenance task: complete or cancel it, then submit.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "assetName", label: "Asset" },
			{ key: "date", label: "Due Date" },
		],
	},
	{
		doctype: "Asset Capitalization",
		label: "Asset Capitalization",
		module: "assets",
		path: "/desk/asset-capitalization",
		icon: "lucide-combine",
		description: "Build a composite asset from stock, other assets and services.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [{ key: "date", label: "Posting Date" }],
	},
	{
		doctype: "Asset Value Adjustment",
		label: "Asset Value Adjustment",
		module: "assets",
		path: "/desk/asset-value-adjustment",
		icon: "lucide-trending-down",
		description: "Revalue or impair an asset. Submitting posts the difference and re-works its depreciation.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "assetName", label: "Asset" },
			{ key: "date", label: "Date" },
		],
	},
	...(
		[
			[
				"BOM",
				"/desk/bom",
				"lucide-layers-3",
				"Bills of materials: what an item is made of, and how.",
				"manufacturing",
			],
			[
				"Work Order",
				"/desk/work-order",
				"lucide-factory",
				"Orders to make items from their BOM.",
				"manufacturing",
			],
			[
				"Job Card",
				"/desk/job-card",
				"lucide-timer",
				"Time and quantity done on each operation.",
				"manufacturing",
			],
			[
				"Production Plan",
				"/desk/production-plan",
				"lucide-calendar-cog",
				"Plan what to make, and the materials it needs.",
				"manufacturing",
			],
			[
				"Material Request",
				"/desk/material-request",
				"lucide-clipboard-list",
				"Requests for materials to buy, move or issue.",
				"stock",
			],
			[
				"Subcontracting Order",
				"/desk/subcontracting-order",
				"lucide-handshake",
				"Finished goods a supplier makes from the materials you send them.",
				"manufacturing",
			],
			[
				"Subcontracting Receipt",
				"/desk/subcontracting-receipt",
				"lucide-package-check",
				"Finished goods received from a subcontractor, valued at materials plus service.",
				"manufacturing",
			],
			[
				"Blanket Order",
				"/desk/blanket-order",
				"lucide-file-signature",
				"An agreed rate and quantity that sales or purchase orders draw on.",
				"manufacturing",
			],
			[
				"Sales Forecast",
				"/desk/sales-forecast",
				"lucide-trending-up",
				"Quantities you expect to sell, by item and date.",
				"manufacturing",
			],
			[
				"Master Production Schedule",
				"/desk/master-production-schedule",
				"lucide-calendar-range",
				"What to make and when, from sales orders and forecasts.",
				"manufacturing",
			],
		] as const
	).map(([doctype, path, icon, description, module]): DoctypeDefinition => ({
		doctype,
		label: doctype,
		module,
		path,
		icon,
		description,
		form: TransactionForm,
		ownSections: true,
		actions: ManufacturingActions,
		listColumns: [
			...(doctype === "Material Request"
				? [{ key: "purpose", label: "Purpose" }]
				: [{ key: "item", label: "Item" }]),
			{ key: "date", label: "Date" },
		],
	})),
	{
		doctype: "Timesheet",
		label: "Timesheet",
		module: "projects",
		path: "/desk/timesheet",
		icon: "lucide-clock",
		description: "Time employees spend on activities, projects and tasks.",
		form: TransactionForm,
		ownSections: true,
		actions: ProjectActions,
		listColumns: [
			{ key: "employee", label: "Employee" },
			{ key: "totalHours", label: "Total Hours" },
		],
	},
	{
		doctype: "Expense Claim",
		label: "Expense Claim",
		module: "projects",
		path: "/desk/expense-claim",
		icon: "lucide-receipt",
		description: "An employee's expenses, approved, posted to their accounts and projects, and paid.",
		form: TransactionForm,
		ownSections: true,
		actions: ExpenseClaimActions,
		listColumns: [
			{ key: "date", label: "Posting Date" },
			{ key: "amount", label: "Sanctioned Amount" },
		],
	},
	{
		doctype: "Salary Slip",
		label: "Salary Slip",
		module: "projects",
		path: "/desk/salary-slip",
		icon: "lucide-wallet",
		description: "Pay for the hours of an employee's timesheets in a period.",
		form: TransactionForm,
		ownSections: true,
		listColumns: [
			{ key: "date", label: "Posting Date" },
			{ key: "amount", label: "Net Pay" },
		],
	},
];

export const doctypeFor = (doctype: string) => DOCTYPES.find((d) => d.doctype === doctype);
