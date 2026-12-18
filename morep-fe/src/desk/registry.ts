import { MANUFACTURING_REPORTS } from "../modules/manufacturing/reports";
import { PROJECTS_REPORTS } from "../modules/projects/reports";
import type { Action, Resource } from "../shared";
import { ACCOUNTS_REPORTS } from "../modules/accounts/reports";

// The desk's modules: one icon in the rail each, and the links in its sidebar. Only modules that exist are listed.
export interface NavLink {
	label: string;
	to: string;
	icon?: string;
	needs?: [Resource, Action];
}

export interface NavGroup {
	label: string;
	icon: string;
	children: NavLink[];
}

export type NavEntry = NavLink | NavGroup;

export interface DeskModule {
	key: string;
	label: string;
	icon: string;
	home: string;
	entries: NavEntry[];
}

export const MODULES: DeskModule[] = [
	{
		key: "setup",
		label: "Setup",
		icon: "lucide-sliders-horizontal",
		home: "/desk/setup",
		entries: [
			{ label: "Home", icon: "lucide-house", to: "/desk/setup" },
			{ label: "Company", icon: "lucide-building-2", to: "/desk/company" },
			{ label: "Companies", icon: "lucide-network", to: "/desk/companies", needs: ["core", "read"] },
			{ label: "Preferences", icon: "lucide-settings-2", to: "/desk/preferences" },
			{ label: "Users", icon: "lucide-users", to: "/desk/user", needs: ["core", "read"] },
			{ label: "Employee", icon: "lucide-id-card", to: "/desk/employee", needs: ["setup", "read"] },
			{ label: "Data Import", icon: "lucide-file-up", to: "/desk/data-import" },
			{
				label: "Reports",
				icon: "lucide-table-properties",
				children: [
					{ label: "Report Builder", to: "/desk/report-builder" },
					{ label: "Saved Reports", to: "/desk/reports" },
				],
			},
			{
				label: "Access",
				icon: "lucide-shield-check",
				children: [
					{ label: "Role", to: "/desk/role", needs: ["core", "read"] },
					{ label: "Role Permissions", to: "/desk/role-permissions", needs: ["core", "read"] },
					{ label: "User Permission", to: "/desk/user-permission", needs: ["core", "read"] },
				],
			},
			{
				label: "Workflow",
				icon: "lucide-workflow",
				children: [
					{ label: "Approvals", to: "/desk/approvals" },
					{ label: "Workflow", to: "/desk/workflow", needs: ["core", "read"] },
					{ label: "Workflow State", to: "/desk/workflow-state", needs: ["core", "read"] },
					{ label: "Workflow Action", to: "/desk/workflow-action", needs: ["core", "read"] },
					{ label: "Notification", to: "/desk/notification", needs: ["core", "read"] },
				],
			},
			{
				label: "Customization",
				icon: "lucide-blocks",
				children: [
					{ label: "Custom Field", to: "/desk/custom-field", needs: ["core", "read"] },
					{ label: "Customize Form", to: "/desk/customize-form", needs: ["core", "read"] },
					{ label: "Custom DocType", to: "/desk/custom-doctype", needs: ["core", "read"] },
					{ label: "Custom Documents", to: "/desk/custom" },
				],
			},
		],
	},
	{
		key: "accounts",
		label: "Accounts",
		icon: "lucide-calculator",
		home: "/desk/account",
		entries: [
			{
				label: "Chart of Accounts",
				icon: "lucide-list-tree",
				to: "/desk/account",
				needs: ["accounts", "read"],
			},
			{
				label: "Journal Entry",
				icon: "lucide-book-open",
				to: "/desk/journal-entry",
				needs: ["accounts", "read"],
			},
			{
				label: "Payment Entry",
				icon: "lucide-banknote",
				to: "/desk/payment-entry",
				needs: ["accounts", "read"],
			},
			{
				label: "Sales Invoice",
				icon: "lucide-receipt-text",
				to: "/desk/sales-invoice",
				needs: ["accounts", "read"],
			},
			{
				label: "Purchase Invoice",
				icon: "lucide-receipt",
				to: "/desk/purchase-invoice",
				needs: ["accounts", "read"],
			},
			{
				label: "Payment Reconciliation",
				icon: "lucide-link",
				to: "/desk/payment-reconciliation",
				needs: ["accounts", "read"],
			},
			{
				label: "Period Closing Voucher",
				icon: "lucide-lock",
				to: "/desk/period-closing-voucher",
				needs: ["accounts", "read"],
			},
			{
				label: "Banking",
				icon: "lucide-landmark",
				children: [
					{ label: "Bank Transaction", to: "/desk/bank-transaction", needs: ["accounts", "read"] },
					{
						label: "Bank Statement Import",
						to: "/desk/bank-statement-import",
						needs: ["accounts", "submit"],
					},
					{ label: "Bank Clearance", to: "/desk/bank-clearance", needs: ["accounts", "read"] },
					{ label: "Bank Account", to: "/desk/bank-account", needs: ["accounts", "read"] },
					{ label: "Bank", to: "/desk/bank", needs: ["accounts", "read"] },
				],
			},
			{
				label: "Payment Terms",
				icon: "lucide-calendar-clock",
				children: [
					{ label: "Payment Term", to: "/desk/payment-term", needs: ["accounts", "read"] },
					{
						label: "Payment Terms Template",
						to: "/desk/payment-terms-template",
						needs: ["accounts", "read"],
					},
				],
			},
			{
				label: "Reports",
				icon: "lucide-chart-column",
				children: ACCOUNTS_REPORTS.map((report) => ({
					label: report.title,
					to: `/desk/${report.slug}`,
					needs: ["accounts", "read"] as [Resource, Action],
				})),
			},
			{
				label: "Currency Exchange",
				icon: "lucide-arrow-left-right",
				to: "/desk/currency-exchange",
				needs: ["accounts", "read"],
			},
			{ label: "Cost Center", icon: "lucide-network", to: "/desk/cost-center", needs: ["accounts", "read"] },
			{
				label: "Fiscal Year",
				icon: "lucide-calendar-range",
				to: "/desk/fiscal-year",
				needs: ["accounts", "read"],
			},
			{
				label: "Taxes",
				icon: "lucide-receipt-text",
				children: [
					{
						label: "Sales Taxes and Charges Template",
						to: "/desk/sales-taxes-and-charges-template",
						needs: ["accounts", "read"],
					},
					{
						label: "Purchase Taxes and Charges Template",
						to: "/desk/purchase-taxes-and-charges-template",
						needs: ["accounts", "read"],
					},
					{ label: "Item Tax Template", to: "/desk/item-tax-template", needs: ["accounts", "read"] },
				],
			},
		],
	},
	{
		key: "selling",
		label: "Selling",
		icon: "lucide-store",
		home: "/desk/sales-order",
		entries: [
			{
				label: "Quotation",
				icon: "lucide-file-signature",
				to: "/desk/quotation",
				needs: ["selling", "read"],
			},
			{
				label: "Sales Order",
				icon: "lucide-clipboard-list",
				to: "/desk/sales-order",
				needs: ["selling", "read"],
			},
			{
				label: "Sales Invoice",
				icon: "lucide-receipt-text",
				to: "/desk/sales-invoice",
				needs: ["accounts", "read"],
			},
			{ label: "Customer", icon: "lucide-contact", to: "/desk/customer", needs: ["selling", "read"] },
			{
				label: "Pricing",
				icon: "lucide-badge-percent",
				children: [
					{ label: "Pricing Rule", to: "/desk/pricing-rule", needs: ["selling", "read"] },
					{ label: "Customer Group", to: "/desk/customer-group", needs: ["selling", "read"] },
				],
			},
		],
	},
	{
		key: "buying",
		label: "Buying",
		icon: "lucide-shopping-cart",
		home: "/desk/purchase-order",
		entries: [
			{
				label: "Purchase Order",
				icon: "lucide-shopping-cart",
				to: "/desk/purchase-order",
				needs: ["buying", "read"],
			},
			{
				label: "Sales Invoice",
				icon: "lucide-receipt-text",
				to: "/desk/sales-invoice",
				needs: ["accounts", "read"],
			},
			{
				label: "Purchase Invoice",
				icon: "lucide-receipt",
				to: "/desk/purchase-invoice",
				needs: ["accounts", "read"],
			},
			{
				label: "Currency Exchange",
				icon: "lucide-arrow-left-right",
				to: "/desk/currency-exchange",
				needs: ["accounts", "read"],
			},
			{ label: "Supplier", icon: "lucide-truck", to: "/desk/supplier", needs: ["buying", "read"] },
			{
				label: "Quotations",
				icon: "lucide-file-text",
				children: [
					{ label: "Request for Quotation", to: "/desk/request-for-quotation", needs: ["buying", "read"] },
					{ label: "Supplier Quotation", to: "/desk/supplier-quotation", needs: ["buying", "read"] },
				],
			},
			{
				label: "Supplier Group",
				icon: "lucide-users",
				to: "/desk/supplier-group",
				needs: ["buying", "read"],
			},
		],
	},
	{
		key: "stock",
		label: "Stock",
		icon: "lucide-warehouse",
		home: "/desk/item",
		entries: [
			{ label: "Item", icon: "lucide-package", to: "/desk/item", needs: ["stock", "read"] },
			{
				label: "Purchase Receipt",
				icon: "lucide-package-check",
				to: "/desk/purchase-receipt",
				needs: ["stock", "read"],
			},
			{ label: "Delivery Note", icon: "lucide-truck", to: "/desk/delivery-note", needs: ["stock", "read"] },
			{
				label: "Stock Entry",
				icon: "lucide-package-plus",
				to: "/desk/stock-entry",
				needs: ["stock", "read"],
			},
			{
				label: "Stock Reconciliation",
				icon: "lucide-clipboard-pen",
				to: "/desk/stock-reconciliation",
				needs: ["stock", "read"],
			},
			{ label: "Warehouse", icon: "lucide-warehouse", to: "/desk/warehouse", needs: ["stock", "read"] },
			{ label: "Pick List", icon: "lucide-list-checks", to: "/desk/pick-list", needs: ["stock", "read"] },
			{
				label: "Shipping",
				icon: "lucide-truck",
				children: [
					{ label: "Packing Slip", to: "/desk/packing-slip", needs: ["stock", "read"] },
					{ label: "Shipment", to: "/desk/shipment", needs: ["stock", "read"] },
				],
			},
			{
				label: "Quality",
				icon: "lucide-clipboard-check",
				children: [
					{ label: "Quality Inspection", to: "/desk/quality-inspection", needs: ["stock", "read"] },
					{
						label: "Quality Inspection Template",
						to: "/desk/quality-inspection-template",
						needs: ["stock", "read"],
					},
					{
						label: "Quality Inspection Parameter",
						to: "/desk/quality-inspection-parameter",
						needs: ["stock", "read"],
					},
				],
			},
			{
				label: "Landed Cost Voucher",
				icon: "lucide-ship",
				to: "/desk/landed-cost-voucher",
				needs: ["stock", "read"],
			},
			{
				label: "Putaway Rule",
				icon: "lucide-arrow-down-to-line",
				to: "/desk/putaway-rule",
				needs: ["stock", "read"],
			},
			{
				label: "Batches and Serials",
				icon: "lucide-scan-barcode",
				children: [
					{ label: "Batch", to: "/desk/batch", needs: ["stock", "read"] },
					{ label: "Serial No", to: "/desk/serial-no", needs: ["stock", "read"] },
				],
			},
			{
				label: "Reports",
				icon: "lucide-chart-column",
				children: [
					{ label: "Stock Balance", to: "/desk/stock-balance", needs: ["stock", "read"] },
					{ label: "Stock Ledger", to: "/desk/stock-ledger", needs: ["stock", "read"] },
					{ label: "Stock Ageing", to: "/desk/stock-ageing", needs: ["stock", "read"] },
					{ label: "Stock Projected Qty", to: "/desk/stock-projected-qty", needs: ["stock", "read"] },
				],
			},
			{ label: "Item Group", icon: "lucide-boxes", to: "/desk/item-group", needs: ["setup", "read"] },
			{ label: "UOM", icon: "lucide-ruler", to: "/desk/uom", needs: ["setup", "read"] },
			{
				label: "Pricing",
				icon: "lucide-tags",
				children: [
					{ label: "Price List", to: "/desk/price-list", needs: ["stock", "read"] },
					{ label: "Item Price", to: "/desk/item-price", needs: ["stock", "read"] },
				],
			},
		],
	},
	{
		key: "manufacturing",
		label: "Manufacturing",
		icon: "lucide-factory",
		home: "/desk/work-order",
		entries: [
			{ label: "BOM", icon: "lucide-layers-3", to: "/desk/bom", needs: ["manufacturing", "read"] },
			{
				label: "Work Order",
				icon: "lucide-factory",
				to: "/desk/work-order",
				needs: ["manufacturing", "read"],
			},
			{ label: "Job Card", icon: "lucide-timer", to: "/desk/job-card", needs: ["manufacturing", "read"] },
			{
				label: "Production Plan",
				icon: "lucide-calendar-cog",
				to: "/desk/production-plan",
				needs: ["manufacturing", "read"],
			},
			{
				label: "Material Request",
				icon: "lucide-clipboard-list",
				to: "/desk/material-request",
				needs: ["stock", "read"],
			},
			{
				label: "Subcontracting",
				icon: "lucide-handshake",
				children: [
					{
						label: "Subcontracting Order",
						to: "/desk/subcontracting-order",
						needs: ["manufacturing", "read"],
					},
					{
						label: "Subcontracting Receipt",
						to: "/desk/subcontracting-receipt",
						needs: ["manufacturing", "read"],
					},
				],
			},
			{
				label: "Planning",
				icon: "lucide-calendar-range",
				children: [
					{ label: "Blanket Order", to: "/desk/blanket-order", needs: ["manufacturing", "read"] },
					{ label: "Sales Forecast", to: "/desk/sales-forecast", needs: ["manufacturing", "read"] },
					{
						label: "Master Production Schedule",
						to: "/desk/master-production-schedule",
						needs: ["manufacturing", "read"],
					},
				],
			},
			{
				label: "Shop Floor",
				icon: "lucide-warehouse",
				children: [
					{ label: "Plant Floor", to: "/desk/plant-floor", needs: ["manufacturing", "read"] },
					{ label: "Downtime Entry", to: "/desk/downtime-entry", needs: ["manufacturing", "read"] },
				],
			},
			{
				label: "Tools",
				icon: "lucide-hammer",
				children: [
					{ label: "BOM Update Tool", to: "/desk/bom-update-tool", needs: ["manufacturing", "write"] },
				],
			},
			{
				label: "Reports",
				icon: "lucide-chart-column",
				children: MANUFACTURING_REPORTS.map((report) => ({
					label: report.title,
					to: `/desk/${report.slug}`,
					needs: ["manufacturing", "read"] as [Resource, Action],
				})),
			},
			{
				label: "Setup",
				icon: "lucide-cog",
				children: [
					{ label: "Workstation", to: "/desk/workstation", needs: ["manufacturing", "read"] },
					{ label: "Workstation Type", to: "/desk/workstation-type", needs: ["manufacturing", "read"] },
					{ label: "Operation", to: "/desk/operation", needs: ["manufacturing", "read"] },
					{ label: "Routing", to: "/desk/routing", needs: ["manufacturing", "read"] },
					{ label: "Item Alternative", to: "/desk/item-alternative", needs: ["stock", "read"] },
				],
			},
		],
	},
	{
		key: "projects",
		label: "Projects",
		icon: "lucide-folder-kanban",
		home: "/desk/project",
		entries: [
			{ label: "Project", icon: "lucide-folder-kanban", to: "/desk/project", needs: ["projects", "read"] },
			{ label: "Task", icon: "lucide-list-checks", to: "/desk/task", needs: ["projects", "read"] },
			{ label: "Timesheet", icon: "lucide-clock", to: "/desk/timesheet", needs: ["projects", "read"] },
			{ label: "Gantt", icon: "lucide-chart-gantt", to: "/desk/project-gantt", needs: ["projects", "read"] },
			{ label: "Kanban", icon: "lucide-kanban", to: "/desk/task-kanban", needs: ["projects", "read"] },
			{
				label: "Project Update",
				icon: "lucide-message-square-text",
				to: "/desk/project-update",
				needs: ["projects", "read"],
			},
			{
				label: "Expenses and Pay",
				icon: "lucide-wallet",
				children: [
					{ label: "Expense Claim", to: "/desk/expense-claim", needs: ["projects", "read"] },
					{ label: "Expense Claim Type", to: "/desk/expense-claim-type", needs: ["projects", "read"] },
					{ label: "Salary Slip", to: "/desk/salary-slip", needs: ["projects", "read"] },
				],
			},
			{
				label: "Setup",
				icon: "lucide-settings-2",
				children: [
					{ label: "Project Type", to: "/desk/project-type", needs: ["projects", "read"] },
					{ label: "Project Template", to: "/desk/project-template", needs: ["projects", "read"] },
					{ label: "Task Type", to: "/desk/task-type", needs: ["projects", "read"] },
				],
			},
			{
				label: "Reports",
				icon: "lucide-chart-column",
				children: PROJECTS_REPORTS.map((report) => ({
					label: report.title,
					to: `/desk/${report.slug}`,
					needs: ["projects", "read"] as [Resource, Action],
				})),
			},
			{
				label: "Activities",
				icon: "lucide-briefcase",
				children: [
					{ label: "Activity Type", to: "/desk/activity-type", needs: ["projects", "read"] },
					{ label: "Activity Cost", to: "/desk/activity-cost", needs: ["projects", "read"] },
				],
			},
		],
	},
	{
		key: "assets",
		label: "Assets",
		icon: "lucide-laptop",
		home: "/desk/asset",
		entries: [
			{ label: "Asset", icon: "lucide-laptop", to: "/desk/asset", needs: ["assets", "read"] },
			{ label: "Asset Movement", icon: "lucide-move", to: "/desk/asset-movement", needs: ["assets", "read"] },
			{ label: "Asset Repair", icon: "lucide-wrench", to: "/desk/asset-repair", needs: ["assets", "read"] },
			{
				label: "Asset Capitalization",
				icon: "lucide-combine",
				to: "/desk/asset-capitalization",
				needs: ["assets", "read"],
			},
			{
				label: "Asset Value Adjustment",
				icon: "lucide-trending-down",
				to: "/desk/asset-value-adjustment",
				needs: ["assets", "read"],
			},
			{
				label: "Maintenance",
				icon: "lucide-calendar-check",
				children: [
					{ label: "Asset Maintenance", to: "/desk/asset-maintenance", needs: ["assets", "read"] },
					{ label: "Asset Maintenance Log", to: "/desk/asset-maintenance-log", needs: ["assets", "read"] },
					{ label: "Asset Maintenance Team", to: "/desk/asset-maintenance-team", needs: ["assets", "read"] },
				],
			},
			{
				label: "Asset Category",
				icon: "lucide-shapes",
				to: "/desk/asset-category",
				needs: ["assets", "read"],
			},
			{ label: "Location", icon: "lucide-map-pin", to: "/desk/location", needs: ["assets", "read"] },
			{ label: "Employee", icon: "lucide-id-card", to: "/desk/employee", needs: ["setup", "read"] },
		],
	},
];

export const isGroup = (entry: NavEntry): entry is NavGroup => "children" in entry;

const links = (module: DeskModule) =>
	module.entries.flatMap((entry) => (isGroup(entry) ? entry.children : [entry]));

// The module that owns a path: the one with the longest link that the path starts with.
export function moduleForPath(path: string): DeskModule {
	let best: { module: DeskModule; length: number } | undefined;
	for (const module of MODULES) {
		for (const link of links(module)) {
			if ((path === link.to || path.startsWith(`${link.to}/`)) && (!best || link.to.length > best.length)) {
				best = { module, length: link.to.length };
			}
		}
	}
	return best?.module ?? MODULES[0];
}
