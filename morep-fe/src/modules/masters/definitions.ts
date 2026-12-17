import ProjectMasterActions from "../projects/ProjectMasterActions.vue";
import type { Component } from "vue";
import {
	DISCOUNT_TYPES,
	DUE_DATE_BASES,
	PERCENT_COMPLETE_METHODS,
	TASK_STATUSES,
	STOP_REASONS,
	ACCOUNT_TYPES,
	CHARGE_TYPES,
	DEPRECIATION_METHODS,
	MAINTENANCE_PERIODICITIES,
	MASTER_DOCTYPES,
	WORKFLOW_DOCSTATUSES,
	WORKFLOW_OPERATORS,
	WORKFLOW_STATE_STYLES,
	NOTIFICATION_CHANNELS,
	NOTIFICATION_EVENTS,
	documentPayloadSchemas,
	FIELD_TYPES,
	RESOURCES,
	type MasterDoctype,
	type Resource,
} from "../../shared";
import { countries } from "../../data/countries";
import type { MasterOption } from "./masters.api";

// How each setup master looks on the desk: list columns, filters, and the form's fields in sections. The API holds
// every rule; these definitions only lay the fields out. Link fields hold ids (itemGroupId); list columns show the
// names the API sends beside them (itemGroup). A link default is a name, swapped for its id when the form loads.
export type FieldType =
	"data" | "link" | "check" | "select" | "date" | "datetime" | "text" | "decimal" | "int" | "table";
// What a link field can point at: a master, an asset or a purchase invoice, or a user or role of the company.
export type LinkDoctype =
	| MasterDoctype
	| "Asset"
	| "User"
	| "Role"
	| "Purchase Invoice"
	| "Purchase Receipt"
	| "BOM"
	| "Work Order"
	| "Sales Invoice"
	| "Journal Entry"
	| "Payment Entry"
	| "Delivery Note"
	| "Stock Entry"
	| "Subcontracting Order";

export interface Field {
	key: string;
	label: string;
	type: FieldType;
	section?: string;
	link?: LinkDoctype;
	// ERPNext's Dynamic Link: the key of the field (on the same row or form) whose value names the linked doctype,
	// such as a party type choosing Customer or Supplier.
	linkBy?: string;
	// Which link options to offer, such as only group accounts for a parent.
	pick?: (option: MasterOption) => boolean;
	options?: readonly string[];
	required?: boolean;
	// Set when creating; fixed afterwards (fiscal year dates).
	createOnly?: boolean;
	// Only on the new form (an Item's standard rate).
	newOnly?: boolean;
	// Shown, never edited (an account's root type comes from its parent).
	readOnly?: boolean;
	columns?: Field[];
	default?: unknown;
}

// A field whose doctype another field names takes that doctype (none until it is chosen).
export const withLink = (field: Field, row: Record<string, unknown>): Field =>
	field.linkBy
		? {
				...field,
				// "Company" (a shipment's own end) links to nothing.
				link:
					row[field.linkBy] === "Company"
						? undefined
						: (row[field.linkBy] as LinkDoctype | undefined) || undefined,
			}
		: field;

export interface MasterDefinition {
	doctype: MasterDoctype;
	// Buttons beyond Save and Delete on a saved row (a project's Request Update, Gantt and Kanban).
	actions?: Component;
	label: string;
	resource: Resource;
	path: string;
	icon: string;
	description: string;
	// The field the form shows as the title, when the name is not meaningful (an Item Price's name is an id).
	titleField?: string;
	// The input field that holds the name when no column keeps it (a UOM's uomName). Filled from the name on load.
	nameField?: string;
	columns: { key: string; label: string }[];
	filters?: { key: string; label: string; options?: { label: string; value: string }[] }[];
	fields: Field[];
	parentField?: string;
}

const enabled = (option: MasterOption) => !option.disabled && option.enabled !== false;
const group = (option: MasterOption) => Boolean(option.isGroup);
const leaf = (option: MasterOption) => !option.isGroup && enabled(option);
const yesNo = (key: string, label: string) => ({
	key,
	label,
	options: [
		{ label: "Yes", value: "Yes" },
		{ label: "No", value: "No" },
	],
});

export const currencyCodes = [...new Set(countries.map((country) => country.currency.code))].sort();

const taxRow = (extra: Field[] = []): Field[] => [
	{
		key: "chargeType",
		label: "Type",
		type: "select",
		options: CHARGE_TYPES,
		required: true,
		default: "On Net Total",
	},
	{ key: "accountHeadId", label: "Account Head", type: "link", link: "Account", pick: leaf, required: true },
	{ key: "rate", label: "Rate", type: "decimal" },
	{ key: "taxAmount", label: "Amount", type: "decimal" },
	{ key: "rowId", label: "Reference Row #", type: "int" },
	{ key: "description", label: "Description", type: "data" },
	{ key: "includedInPrintRate", label: "Included in Rate", type: "check" },
	...extra,
];

const taxTemplate = (
	doctype: MasterDoctype,
	label: string,
	extra: Field[] = [],
): Omit<MasterDefinition, "path" | "resource"> => ({
	doctype,
	label,
	icon: "lucide-receipt-text",
	description: `Taxes and charges applied together on ${doctype.startsWith("Sales") ? "sales" : "purchases"}.`,
	columns: [
		{ key: "name", label: "Name" },
		{ key: "title", label: "Title" },
		{ key: "isDefault", label: "Default" },
	],
	filters: [{ key: "name", label: "Name" }],
	fields: [
		{ key: "title", label: "Title", type: "data", required: true },
		{ key: "isDefault", label: "Default", type: "check" },
		{ key: "disabled", label: "Disabled", type: "check" },
		{ key: "taxes", label: "Taxes and Charges", type: "table", section: "Taxes", columns: taxRow(extra) },
	],
});

const party = (kind: "Customer" | "Supplier"): Field[] => [
	{
		key: `${kind.toLowerCase()}Name`,
		label: `${kind} Name`,
		type: "data",
		required: true,
	},
	{
		key: `${kind.toLowerCase()}Type`,
		label: `${kind} Type`,
		type: "select",
		options: ["Company", "Individual", "Partnership"],
		default: "Company",
	},
	{ key: "disabled", label: "Disabled", type: "check" },
	{
		key: "defaultCurrency",
		label: "Billing Currency",
		type: "select",
		options: currencyCodes,
		section: "Defaults",
	},
	{
		key: "defaultPriceListId",
		label: "Default Price List",
		type: "link",
		link: "Price List",
		pick: (option) => enabled(option) && Boolean(kind === "Customer" ? option.selling : option.buying),
		section: "Defaults",
	},
	{ key: "taxId", label: "Tax ID", type: "data", section: "Defaults" },
	{
		key: "paymentTermsTemplateId",
		label: "Default Payment Terms Template",
		type: "link",
		link: "Payment Terms Template",
		section: "Defaults",
	},
	{ key: "email", label: "Email", type: "data", section: "Contact" },
	{ key: "phone", label: "Phone", type: "data", section: "Contact" },
];

const DEFINITIONS: Omit<MasterDefinition, "path" | "resource">[] = [
	{
		doctype: "Account",
		label: "Chart of Accounts",
		icon: "lucide-list-tree",
		description: "The accounts your ledger posts to, grouped in a tree.",
		parentField: "parentAccountId",
		columns: [
			{ key: "name", label: "Account" },
			{ key: "rootType", label: "Root Type" },
			{ key: "accountType", label: "Account Type" },
		],
		filters: [
			{ key: "name", label: "Account" },
			{
				key: "rootType",
				label: "Root Type",
				options: ["Asset", "Liability", "Equity", "Income", "Expense"].map((value) => ({
					label: value,
					value,
				})),
			},
			yesNo("isGroup", "Is Group"),
		],
		fields: [
			{ key: "accountName", label: "Account Name", type: "data", required: true },
			{ key: "accountNumber", label: "Account Number", type: "data" },
			{
				key: "parentAccountId",
				label: "Parent Account",
				type: "link",
				link: "Account",
				pick: group,
				required: true,
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
			{ key: "rootType", label: "Root Type", type: "data", readOnly: true },
			{ key: "reportType", label: "Report Type", type: "data", readOnly: true },
			{
				key: "accountType",
				label: "Account Type",
				type: "select",
				options: ACCOUNT_TYPES,
				section: "Details",
			},
			{ key: "currency", label: "Currency", type: "select", options: currencyCodes, section: "Details" },
			{ key: "taxRate", label: "Rate", type: "decimal", section: "Details" },
			{ key: "frozen", label: "Frozen", type: "check", section: "Details" },
			{ key: "disabled", label: "Disabled", type: "check", section: "Details" },
		],
	},
	{
		doctype: "Cost Center",
		label: "Cost Center",
		icon: "lucide-network",
		description: "Where income and expenses are tracked, grouped in a tree.",
		parentField: "parentCostCenterId",
		columns: [
			{ key: "name", label: "Cost Center" },
			{ key: "parentCostCenter", label: "Parent" },
		],
		filters: [{ key: "name", label: "Cost Center" }, yesNo("isGroup", "Is Group")],
		fields: [
			{ key: "costCenterName", label: "Cost Center Name", type: "data", required: true },
			{
				key: "parentCostCenterId",
				label: "Parent Cost Center",
				type: "link",
				link: "Cost Center",
				pick: group,
				required: true,
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
			{ key: "disabled", label: "Disabled", type: "check" },
		],
	},
	{
		doctype: "Fiscal Year",
		label: "Fiscal Year",
		icon: "lucide-calendar-range",
		description: "The years your books are kept in. Postings need a date inside one.",
		nameField: "year",
		columns: [
			{ key: "name", label: "Year" },
			{ key: "startDate", label: "Start Date" },
			{ key: "endDate", label: "End Date" },
		],
		fields: [
			{ key: "year", label: "Year Name", type: "data", required: true },
			{ key: "startDate", label: "Year Start Date", type: "date", required: true, createOnly: true },
			{ key: "endDate", label: "Year End Date", type: "date", required: true, createOnly: true },
			{ key: "isShortYear", label: "Is Short/Long Year", type: "check", createOnly: true },
			{ key: "disabled", label: "Disabled", type: "check" },
		],
	},
	taxTemplate("Sales Taxes and Charges Template", "Sales Taxes and Charges Template"),
	taxTemplate("Purchase Taxes and Charges Template", "Purchase Taxes and Charges Template", [
		{
			key: "category",
			label: "Consider Tax or Charge for",
			type: "select",
			options: ["Total", "Valuation", "Valuation and Total"],
			default: "Total",
		},
		{
			key: "addDeductTax",
			label: "Add or Deduct",
			type: "select",
			options: ["Add", "Deduct"],
			default: "Add",
		},
	]),
	{
		doctype: "Item Tax Template",
		label: "Item Tax Template",
		icon: "lucide-percent",
		description: "Tax rates that apply to particular items.",
		columns: [
			{ key: "name", label: "Name" },
			{ key: "title", label: "Title" },
		],
		fields: [
			{ key: "title", label: "Title", type: "data", required: true },
			{ key: "disabled", label: "Disabled", type: "check" },
			{
				key: "taxes",
				label: "Tax Rates",
				type: "table",
				section: "Taxes",
				columns: [
					{ key: "taxTypeId", label: "Tax Type", type: "link", link: "Account", pick: leaf, required: true },
					{ key: "taxRate", label: "Tax Rate", type: "decimal", required: true, default: "0" },
				],
			},
		],
	},
	{
		doctype: "UOM",
		label: "UOM",
		icon: "lucide-ruler",
		description: "Units of measure for items.",
		nameField: "uomName",
		columns: [
			{ key: "name", label: "UOM Name" },
			{ key: "mustBeWholeNumber", label: "Must be Whole Number" },
		],
		filters: [{ key: "name", label: "UOM Name" }],
		fields: [
			{ key: "uomName", label: "UOM Name", type: "data", required: true },
			{ key: "mustBeWholeNumber", label: "Must be Whole Number", type: "check" },
			{ key: "enabled", label: "Enabled", type: "check", default: true },
		],
	},
	{
		doctype: "Item Group",
		label: "Item Group",
		icon: "lucide-boxes",
		description: "Groups that classify your items, in a tree.",
		parentField: "parentItemGroupId",
		nameField: "itemGroupName",
		columns: [
			{ key: "name", label: "Item Group" },
			{ key: "parentItemGroup", label: "Parent" },
		],
		filters: [{ key: "name", label: "Item Group" }, yesNo("isGroup", "Is Group")],
		fields: [
			{ key: "itemGroupName", label: "Item Group Name", type: "data", required: true },
			{
				key: "parentItemGroupId",
				label: "Parent Item Group",
				type: "link",
				link: "Item Group",
				pick: group,
				required: true,
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
		],
	},
	{
		doctype: "Warehouse",
		label: "Warehouse",
		icon: "lucide-warehouse",
		description: "Places where you keep stock, in a tree.",
		parentField: "parentWarehouseId",
		columns: [
			{ key: "name", label: "Warehouse" },
			{ key: "parentWarehouse", label: "Parent" },
		],
		filters: [{ key: "name", label: "Warehouse" }, yesNo("isGroup", "Is Group")],
		fields: [
			{ key: "warehouseName", label: "Warehouse Name", type: "data", required: true },
			{
				key: "parentWarehouseId",
				label: "Parent Warehouse",
				type: "link",
				link: "Warehouse",
				pick: group,
				required: true,
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
			{ key: "warehouseType", label: "Warehouse Type", type: "select", options: ["Transit"] },
			{ key: "disabled", label: "Disabled", type: "check" },
		],
	},
	{
		doctype: "Price List",
		label: "Price List",
		icon: "lucide-tags",
		description: "Sets of buying or selling prices in one currency.",
		nameField: "priceListName",
		columns: [
			{ key: "name", label: "Price List" },
			{ key: "currency", label: "Currency" },
			{ key: "enabled", label: "Enabled" },
		],
		fields: [
			{ key: "priceListName", label: "Price List Name", type: "data", required: true },
			{ key: "currency", label: "Currency", type: "select", options: currencyCodes, required: true },
			{ key: "enabled", label: "Enabled", type: "check", default: true },
			{ key: "buying", label: "Buying", type: "check" },
			{ key: "selling", label: "Selling", type: "check" },
		],
	},
	{
		doctype: "Item",
		label: "Item",
		icon: "lucide-package",
		description: "The products and services you buy, sell or keep in stock.",
		nameField: "itemCode",
		columns: [
			{ key: "itemName", label: "Item Name" },
			{ key: "name", label: "Item Code" },
			{ key: "itemGroup", label: "Item Group" },
		],
		filters: [
			{ key: "name", label: "Item Code" },
			{ key: "itemGroup", label: "Item Group" },
			yesNo("isStockItem", "Maintain Stock"),
		],
		fields: [
			{ key: "itemCode", label: "Item Code", type: "data", required: true },
			{ key: "itemName", label: "Item Name", type: "data" },
			{
				key: "itemGroupId",
				label: "Item Group",
				type: "link",
				link: "Item Group",
				required: true,
				default: "Products",
			},
			{
				key: "stockUomId",
				label: "Default Unit of Measure",
				type: "link",
				link: "UOM",
				pick: enabled,
				required: true,
				default: "Nos",
			},
			{ key: "disabled", label: "Disabled", type: "check" },
			{ key: "isStockItem", label: "Maintain Stock", type: "check", default: true },
			{ key: "isFixedAsset", label: "Is Fixed Asset", type: "check" },
			{ key: "assetCategoryId", label: "Asset Category", type: "link", link: "Asset Category" },
			{ key: "standardRate", label: "Standard Selling Rate", type: "decimal", newOnly: true },
			{ key: "hasBatchNo", label: "Has Batch No", type: "check", section: "Batches and Serial Numbers" },
			{
				key: "createNewBatch",
				label: "Automatically Create New Batch",
				type: "check",
				section: "Batches and Serial Numbers",
			},
			{
				key: "batchNumberSeries",
				label: "Batch Number Series",
				type: "data",
				section: "Batches and Serial Numbers",
			},
			{
				key: "hasExpiryDate",
				label: "Has Expiry Date",
				type: "check",
				section: "Batches and Serial Numbers",
			},
			{
				key: "shelfLifeInDays",
				label: "Shelf Life In Days",
				type: "int",
				section: "Batches and Serial Numbers",
			},
			{ key: "hasSerialNo", label: "Has Serial No", type: "check", section: "Batches and Serial Numbers" },
			{
				key: "serialNoSeries",
				label: "Serial Number Series",
				type: "data",
				section: "Batches and Serial Numbers",
			},
			{
				key: "inspectionRequiredBeforePurchase",
				label: "Inspection Required before Purchase",
				type: "check",
				section: "Quality Inspection",
			},
			{
				key: "inspectionRequiredBeforeDelivery",
				label: "Inspection Required before Delivery",
				type: "check",
				section: "Quality Inspection",
			},
			{
				key: "qualityInspectionTemplateId",
				label: "Quality Inspection Template",
				type: "link",
				link: "Quality Inspection Template",
				section: "Quality Inspection",
			},
			{ key: "weightPerUnit", label: "Weight Per Unit", type: "decimal", section: "Weight" },
			{ key: "weightUomId", label: "Weight UOM", type: "link", link: "UOM", section: "Weight" },
			{ key: "description", label: "Description", type: "text", section: "Description" },
			{
				key: "isSalesItem",
				label: "Is Sales Item",
				type: "check",
				section: "Sales and Purchase",
				default: true,
			},
			{
				key: "isPurchaseItem",
				label: "Is Purchase Item",
				type: "check",
				section: "Sales and Purchase",
				default: true,
			},
			{
				key: "defaultWarehouseId",
				label: "Default Warehouse",
				type: "link",
				link: "Warehouse",
				pick: leaf,
				section: "Sales and Purchase",
			},
			{
				key: "itemTaxTemplateId",
				label: "Item Tax Template",
				type: "link",
				link: "Item Tax Template",
				pick: enabled,
				section: "Sales and Purchase",
			},
			{
				key: "uoms",
				label: "UOMs",
				type: "table",
				section: "Units of Measure",
				columns: [
					{ key: "uomId", label: "UOM", type: "link", link: "UOM", pick: enabled, required: true },
					{
						key: "conversionFactor",
						label: "Conversion Factor",
						type: "decimal",
						required: true,
						default: "1",
					},
				],
			},
		],
	},
	{
		doctype: "Item Price",
		label: "Item Price",
		icon: "lucide-badge-dollar-sign",
		description: "An item's rate in a price list.",
		titleField: "item",
		columns: [
			{ key: "item", label: "Item Code" },
			{ key: "priceList", label: "Price List" },
			{ key: "rate", label: "Rate" },
		],
		filters: [
			{ key: "item", label: "Item Code" },
			{ key: "priceList", label: "Price List" },
		],
		fields: [
			{ key: "itemId", label: "Item Code", type: "link", link: "Item", pick: enabled, required: true },
			{
				key: "priceListId",
				label: "Price List",
				type: "link",
				link: "Price List",
				pick: enabled,
				required: true,
				default: "Standard Selling",
			},
			{ key: "uomId", label: "UOM", type: "link", link: "UOM", pick: enabled },
			{ key: "rate", label: "Rate", type: "decimal", required: true },
		],
	},
	{
		doctype: "Customer",
		label: "Customer",
		icon: "lucide-contact",
		description: "The people and organisations you sell to.",
		columns: [
			{ key: "name", label: "Customer Name" },
			{ key: "customerType", label: "Customer Type" },
		],
		filters: [{ key: "name", label: "Customer Name" }],
		fields: [
			...party("Customer").slice(0, 2),
			{
				key: "customerGroupId",
				label: "Customer Group",
				type: "link",
				link: "Customer Group",
				pick: (option) => !option.isGroup,
			},
			...party("Customer").slice(2),
			{
				key: "receivableAccountId",
				label: "Receivable Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Receivable",
				section: "Accounting",
			},
			{ key: "creditLimit", label: "Credit Limit", type: "decimal", section: "Credit Limit" },
			{
				key: "bypassCreditLimitCheck",
				label: "Bypass Credit Limit Check at Sales Order",
				type: "check",
				section: "Credit Limit",
			},
		],
	},
	{
		doctype: "Customer Group",
		label: "Customer Group",
		icon: "lucide-users-round",
		description: "Groups that classify your customers, in a tree.",
		parentField: "parentCustomerGroupId",
		nameField: "customerGroupName",
		columns: [
			{ key: "name", label: "Customer Group" },
			{ key: "parentCustomerGroup", label: "Parent" },
		],
		filters: [{ key: "name", label: "Customer Group" }, yesNo("isGroup", "Is Group")],
		fields: [
			{ key: "customerGroupName", label: "Customer Group Name", type: "data", required: true },
			{
				key: "parentCustomerGroupId",
				label: "Parent Customer Group",
				type: "link",
				link: "Customer Group",
				pick: group,
				required: true,
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
			{ key: "creditLimit", label: "Credit Limit", type: "decimal", section: "Credit Limit" },
		],
	},
	{
		doctype: "Pricing Rule",
		label: "Pricing Rule",
		icon: "lucide-badge-percent",
		description: "Discounts or special rates on items or item groups, for everyone or some customers.",
		titleField: "title",
		columns: [
			{ key: "name", label: "Title" },
			{ key: "rateOrDiscount", label: "Rate or Discount" },
			{ key: "priority", label: "Priority" },
		],
		filters: [{ key: "name", label: "Title" }, yesNo("disabled", "Disabled")],
		fields: [
			{ key: "title", label: "Title", type: "data", required: true },
			{ key: "disabled", label: "Disable", type: "check" },
			{
				key: "applyOn",
				label: "Apply On",
				type: "select",
				options: ["Item Code", "Item Group"],
				required: true,
				default: "Item Code",
			},
			{
				key: "items",
				label: "Items or Item Groups",
				type: "table",
				section: "Apply On",
				columns: [
					{ key: "itemId", label: "Item", type: "link", link: "Item", pick: enabled },
					{ key: "itemGroupId", label: "Item Group", type: "link", link: "Item Group" },
				],
			},
			{
				key: "applicableFor",
				label: "Applicable For",
				type: "select",
				options: ["Customer", "Customer Group"],
				section: "Party",
			},
			{
				key: "customerId",
				label: "Customer",
				type: "link",
				link: "Customer",
				pick: enabled,
				section: "Party",
			},
			{
				key: "customerGroupId",
				label: "Customer Group",
				type: "link",
				link: "Customer Group",
				section: "Party",
			},
			{ key: "minQty", label: "Min Qty", type: "decimal", section: "Quantity and Validity" },
			{ key: "maxQty", label: "Max Qty", type: "decimal", section: "Quantity and Validity" },
			{ key: "validFrom", label: "Valid From", type: "date", section: "Quantity and Validity" },
			{ key: "validUpto", label: "Valid Upto", type: "date", section: "Quantity and Validity" },
			{ key: "priority", label: "Priority", type: "int", section: "Quantity and Validity" },
			{
				key: "rateOrDiscount",
				label: "Rate or Discount",
				type: "select",
				options: ["Rate", "Discount Percentage", "Discount Amount"],
				required: true,
				default: "Discount Percentage",
				section: "Price Discount",
			},
			{ key: "rate", label: "Rate", type: "decimal", section: "Price Discount" },
			{ key: "discountPercentage", label: "Discount Percentage", type: "decimal", section: "Price Discount" },
			{ key: "discountAmount", label: "Discount Amount", type: "decimal", section: "Price Discount" },
		],
	},
	{
		doctype: "Currency Exchange",
		label: "Currency Exchange",
		icon: "lucide-arrow-left-right",
		description: "Exchange rates by date. Documents use them when your preferences say so.",
		columns: [
			{ key: "name", label: "Name" },
			{ key: "exchangeRate", label: "Exchange Rate" },
		],
		filters: [{ key: "name", label: "Name" }],
		fields: [
			{ key: "date", label: "Date", type: "date", required: true },
			{ key: "fromCurrency", label: "From Currency", type: "select", options: currencyCodes, required: true },
			{ key: "toCurrency", label: "To Currency", type: "select", options: currencyCodes, required: true },
			{ key: "exchangeRate", label: "Exchange Rate", type: "decimal", required: true },
			{ key: "forBuying", label: "For Buying", type: "check", default: true },
			{ key: "forSelling", label: "For Selling", type: "check", default: true },
		],
	},
	{
		doctype: "Supplier",
		label: "Supplier",
		icon: "lucide-truck",
		description: "The people and organisations you buy from.",
		columns: [
			{ key: "name", label: "Supplier Name" },
			{ key: "supplierType", label: "Supplier Type" },
		],
		filters: [{ key: "name", label: "Supplier Name" }],
		fields: [
			...party("Supplier").slice(0, 2),
			{
				key: "supplierGroupId",
				label: "Supplier Group",
				type: "link",
				link: "Supplier Group",
				pick: (option) => !option.isGroup,
			},
			{
				key: "country",
				label: "Country",
				type: "select",
				options: countries.map((country) => country.name),
			},
			...party("Supplier").slice(2),
			{
				key: "payableAccountId",
				label: "Payable Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Payable",
				section: "Accounting",
			},
			{ key: "onHold", label: "Block Supplier", type: "check", section: "Hold" },
			{
				key: "holdType",
				label: "Hold Type",
				type: "select",
				options: ["All", "Invoices", "Payments"],
				section: "Hold",
			},
			{ key: "releaseDate", label: "Release Date", type: "date", section: "Hold" },
		],
	},
	{
		doctype: "Supplier Group",
		label: "Supplier Group",
		icon: "lucide-users",
		description: "Groups that classify your suppliers, in a tree.",
		parentField: "parentSupplierGroupId",
		nameField: "supplierGroupName",
		columns: [
			{ key: "name", label: "Supplier Group" },
			{ key: "parentSupplierGroup", label: "Parent" },
		],
		filters: [{ key: "name", label: "Supplier Group" }, yesNo("isGroup", "Is Group")],
		fields: [
			{ key: "supplierGroupName", label: "Supplier Group Name", type: "data", required: true },
			{
				key: "parentSupplierGroupId",
				label: "Parent Supplier Group",
				type: "link",
				link: "Supplier Group",
				pick: group,
				required: true,
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
		],
	},
	{
		doctype: "Asset Category",
		label: "Asset Category",
		icon: "lucide-shapes",
		description: "Kinds of assets, with the accounts they post to and how they depreciate.",
		nameField: "assetCategoryName",
		columns: [
			{ key: "name", label: "Asset Category" },
			{ key: "fixedAssetAccount", label: "Fixed Asset Account" },
			{ key: "depreciationMethod", label: "Depreciation Method" },
		],
		filters: [{ key: "name", label: "Asset Category" }],
		fields: [
			{ key: "assetCategoryName", label: "Asset Category Name", type: "data", required: true },
			{ key: "nonDepreciableCategory", label: "Non Depreciable Category", type: "check" },
			{
				key: "fixedAssetAccountId",
				label: "Fixed Asset Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Fixed Asset",
				required: true,
				section: "Accounts",
			},
			{
				key: "accumulatedDepreciationAccountId",
				label: "Accumulated Depreciation Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Accumulated Depreciation",
				section: "Accounts",
			},
			{
				key: "depreciationExpenseAccountId",
				label: "Depreciation Expense Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Depreciation",
				section: "Accounts",
			},
			{
				key: "enableCwipAccounting",
				label: "Enable Capital Work in Progress Accounting",
				type: "check",
				section: "Accounts",
			},
			{
				key: "capitalWorkInProgressAccountId",
				label: "Capital Work in Progress Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Capital Work in Progress",
				section: "Accounts",
			},
			{
				key: "depreciationMethod",
				label: "Depreciation Method",
				type: "select",
				options: DEPRECIATION_METHODS,
				section: "Depreciation",
			},
			{
				key: "totalNumberOfDepreciations",
				label: "Total Number of Depreciations",
				type: "int",
				section: "Depreciation",
			},
			{
				key: "frequencyOfDepreciation",
				label: "Frequency of Depreciation (Months)",
				type: "int",
				section: "Depreciation",
			},
		],
	},
	{
		doctype: "Batch",
		label: "Batch",
		icon: "lucide-layers",
		description: "Lots of a batch item, each with its own quantity and expiry.",
		nameField: "batchId",
		columns: [
			{ key: "name", label: "Batch ID" },
			{ key: "item", label: "Item" },
			{ key: "expiryDate", label: "Expiry Date" },
		],
		filters: [
			{ key: "name", label: "Batch ID" },
			{ key: "item", label: "Item" },
		],
		fields: [
			{ key: "batchId", label: "Batch ID", type: "data", required: true },
			{
				key: "itemId",
				label: "Item",
				type: "link",
				link: "Item",
				pick: (option) => enabled(option) && Boolean(option.hasBatchNo),
				required: true,
				createOnly: true,
			},
			{ key: "manufacturingDate", label: "Manufacturing Date", type: "date" },
			{ key: "expiryDate", label: "Expiry Date", type: "date" },
			{ key: "disabled", label: "Disabled", type: "check" },
			{ key: "description", label: "Description", type: "text", section: "Description" },
		],
	},
	{
		doctype: "Serial No",
		label: "Serial No",
		icon: "lucide-scan-barcode",
		description: "Single units of a serial item; receipts make them and stock moves them.",
		nameField: "serialNo",
		columns: [
			{ key: "name", label: "Serial No" },
			{ key: "item", label: "Item" },
			{ key: "status", label: "Status" },
		],
		filters: [
			{ key: "name", label: "Serial No" },
			{ key: "item", label: "Item" },
		],
		fields: [
			{ key: "serialNo", label: "Serial No", type: "data", required: true },
			{
				key: "itemId",
				label: "Item",
				type: "link",
				link: "Item",
				pick: (option) => enabled(option) && Boolean(option.hasSerialNo),
				required: true,
				createOnly: true,
			},
			{ key: "status", label: "Status", type: "data", readOnly: true },
			{ key: "warehouseId", label: "Warehouse", type: "link", link: "Warehouse", readOnly: true },
			{ key: "description", label: "Description", type: "text", section: "Description" },
		],
	},
	{
		doctype: "Workstation",
		label: "Workstation",
		icon: "lucide-hammer",
		description: "Where operations run, and what an hour there costs.",
		nameField: "workstationName",
		columns: [
			{ key: "name", label: "Workstation" },
			{ key: "hourRate", label: "Hour Rate" },
		],
		filters: [{ key: "name", label: "Workstation" }],
		fields: [
			{ key: "workstationName", label: "Workstation Name", type: "data", required: true },
			{ key: "workstationTypeId", label: "Workstation Type", type: "link", link: "Workstation Type" },
			{ key: "plantFloorId", label: "Plant Floor", type: "link", link: "Plant Floor" },
			{ key: "productionCapacity", label: "Job Capacity", type: "int", default: "1" },
			{
				key: "hourRateElectricity",
				label: "Electricity Cost",
				type: "decimal",
				section: "Operating Costs (per hour)",
			},
			{
				key: "hourRateConsumable",
				label: "Consumable Cost",
				type: "decimal",
				section: "Operating Costs (per hour)",
			},
			{ key: "hourRateRent", label: "Rent Cost", type: "decimal", section: "Operating Costs (per hour)" },
			{ key: "hourRateLabour", label: "Wages", type: "decimal", section: "Operating Costs (per hour)" },
			{
				key: "hourRate",
				label: "Hour Rate",
				type: "decimal",
				readOnly: true,
				section: "Operating Costs (per hour)",
			},
			{
				// Blank: all day. Times are HH:MM.
				key: "workingHours",
				label: "Working Hours",
				type: "table",
				section: "Working Hours",
				columns: [
					{ key: "startTime", label: "Start Time", type: "data", required: true },
					{ key: "endTime", label: "End Time", type: "data", required: true },
				],
			},
		],
	},
	{
		doctype: "Operation",
		label: "Operation",
		icon: "lucide-cog",
		description: "Steps of production, each run at a workstation.",
		nameField: "operationName",
		columns: [
			{ key: "name", label: "Operation" },
			{ key: "workstation", label: "Default Workstation" },
		],
		filters: [{ key: "name", label: "Operation" }],
		fields: [
			{ key: "operationName", label: "Operation Name", type: "data", required: true },
			{ key: "workstationId", label: "Default Workstation", type: "link", link: "Workstation" },
			{ key: "description", label: "Description", type: "text", section: "Description" },
			{
				key: "subOperations",
				label: "Sub Operations",
				type: "table",
				section: "Sub Operations",
				columns: [
					{ key: "operationId", label: "Operation", type: "link", link: "Operation", required: true },
					{ key: "timeInMins", label: "Time (mins)", type: "decimal", required: true },
				],
			},
			{
				key: "totalOperationTime",
				label: "Total Operation Time (mins)",
				type: "decimal",
				readOnly: true,
				section: "Sub Operations",
			},
		],
	},
	{
		doctype: "Workstation Type",
		label: "Workstation Type",
		icon: "lucide-wrench",
		description: "A kind of workstation, with the hour rates its workstations take when they set none.",
		nameField: "workstationType",
		columns: [
			{ key: "name", label: "Workstation Type" },
			{ key: "hourRate", label: "Hour Rate" },
		],
		filters: [{ key: "name", label: "Workstation Type" }],
		fields: [
			{ key: "workstationType", label: "Workstation Type", type: "data", required: true },
			{
				key: "hourRateElectricity",
				label: "Electricity Cost",
				type: "decimal",
				section: "Operating Costs (per hour)",
			},
			{
				key: "hourRateConsumable",
				label: "Consumable Cost",
				type: "decimal",
				section: "Operating Costs (per hour)",
			},
			{ key: "hourRateRent", label: "Rent Cost", type: "decimal", section: "Operating Costs (per hour)" },
			{ key: "hourRateLabour", label: "Wages", type: "decimal", section: "Operating Costs (per hour)" },
			{
				key: "hourRate",
				label: "Hour Rate",
				type: "decimal",
				readOnly: true,
				section: "Operating Costs (per hour)",
			},
			{ key: "description", label: "Description", type: "text", section: "Description" },
		],
	},
	{
		doctype: "Plant Floor",
		label: "Plant Floor",
		icon: "lucide-warehouse",
		description: "A floor of the plant, and whether each of its workstations is running.",
		nameField: "floorName",
		columns: [{ key: "name", label: "Floor" }],
		filters: [{ key: "name", label: "Floor" }],
		fields: [
			{ key: "floorName", label: "Floor Name", type: "data", required: true },
			{ key: "warehouseId", label: "Warehouse", type: "link", link: "Warehouse" },
			{
				// Off while a downtime is open, Production while a job card is running, else Idle.
				key: "workstations",
				label: "Workstations",
				type: "table",
				readOnly: true,
				section: "Workstations",
				columns: [
					{ key: "workstation", label: "Workstation", type: "data", readOnly: true },
					{ key: "status", label: "Status", type: "data", readOnly: true },
				],
			},
		],
	},
	{
		doctype: "Downtime Entry",
		label: "Downtime Entry",
		icon: "lucide-circle-pause",
		description: "When a workstation stopped, why, and for how long.",
		columns: [
			{ key: "name", label: "Downtime Entry" },
			{ key: "workstation", label: "Workstation" },
			{ key: "stopReason", label: "Stop Reason" },
			{ key: "downtime", label: "Downtime (mins)" },
		],
		filters: [{ key: "name", label: "Downtime Entry" }],
		fields: [
			{ key: "workstationId", label: "Workstation", type: "link", link: "Workstation", required: true },
			{ key: "operatorId", label: "Operator", type: "link", link: "Employee" },
			{ key: "fromTime", label: "From Time", type: "datetime", required: true },
			{ key: "toTime", label: "To Time", type: "datetime" },
			{ key: "stopReason", label: "Stop Reason", type: "select", options: STOP_REASONS, default: "Other" },
			{ key: "downtime", label: "Downtime (mins)", type: "decimal", readOnly: true },
			{ key: "remarks", label: "Remarks", type: "text" },
		],
	},
	{
		doctype: "Routing",
		label: "Routing",
		icon: "lucide-route",
		description: "A sequence of operations a BOM can take.",
		nameField: "routingName",
		columns: [{ key: "name", label: "Routing" }],
		filters: [{ key: "name", label: "Routing" }],
		fields: [
			{ key: "routingName", label: "Routing Name", type: "data", required: true },
			{ key: "disabled", label: "Disabled", type: "check" },
			{
				key: "operations",
				label: "Operations",
				type: "table",
				section: "Operations",
				columns: [
					{ key: "operationId", label: "Operation", type: "link", link: "Operation", required: true },
					{ key: "workstationId", label: "Workstation", type: "link", link: "Workstation" },
					{ key: "timeInMins", label: "Operation Time (mins)", type: "decimal", required: true },
					{ key: "sequenceId", label: "Sequence ID", type: "int" },
				],
			},
		],
	},
	{
		doctype: "Project",
		label: "Project",
		icon: "lucide-folder-kanban",
		description: "Work for a customer or for yourselves, with its tasks, time and costs.",
		nameField: "projectName",
		columns: [
			{ key: "name", label: "Project" },
			{ key: "status", label: "Status" },
			{ key: "percentComplete", label: "% Complete" },
		],
		filters: [
			{ key: "name", label: "Project" },
			{ key: "status", label: "Status" },
		],
		fields: [
			{ key: "projectName", label: "Project Name", type: "data", required: true },
			{
				key: "status",
				label: "Status",
				type: "select",
				options: ["Open", "Completed", "Cancelled"],
				default: "Open",
			},
			{
				key: "priority",
				label: "Priority",
				type: "select",
				options: ["Low", "Medium", "High"],
				default: "Medium",
			},
			{ key: "customerId", label: "Customer", type: "link", link: "Customer", pick: enabled },
			{ key: "expectedStartDate", label: "Expected Start Date", type: "date" },
			{ key: "expectedEndDate", label: "Expected End Date", type: "date" },
			{
				key: "percentCompleteMethod",
				label: "% Complete Method",
				type: "select",
				options: PERCENT_COMPLETE_METHODS,
				default: "Task Completion",
				section: "Progress",
			},
			{ key: "percentComplete", label: "% Complete", type: "decimal", section: "Progress" },
			{
				key: "actualTime",
				label: "Actual Time in Hours",
				type: "decimal",
				readOnly: true,
				section: "Progress",
			},
			{
				key: "costCenterId",
				label: "Cost Center",
				type: "link",
				link: "Cost Center",
				pick: leaf,
				section: "Costing",
			},
			{ key: "estimatedCosting", label: "Estimated Cost", type: "decimal", section: "Costing" },
			...(
				[
					["totalCostingAmount", "Total Costing Amount (via Timesheet)"],
					["totalBillableAmount", "Total Billable Amount (via Timesheet)"],
					["totalPurchaseCost", "Total Purchase Cost (via Purchase Invoice)"],
					["totalConsumedMaterialCost", "Total Consumed Material Cost (via Stock Entry)"],
					["totalSalesAmount", "Total Sales Amount (via Sales Order)"],
					["totalBilledAmount", "Total Billed Amount (via Sales Invoice)"],
					["totalExpenseClaim", "Total Expense Claim (via Expense Claim)"],
					["grossMargin", "Gross Margin"],
					["perGrossMargin", "Gross Margin %"],
				] as const
			).map(([key, label]): Field => ({ key, label, type: "decimal", readOnly: true, section: "Costing" })),
			{ key: "notes", label: "Notes", type: "text", section: "Notes" },
			{ key: "projectTypeId", label: "Project Type", type: "link", link: "Project Type", section: "Details" },
			{
				key: "projectTemplateId",
				label: "From Template",
				type: "link",
				link: "Project Template",
				newOnly: true,
				section: "Details",
			},
			{
				key: "users",
				label: "Users",
				type: "table",
				section: "Users",
				columns: [{ key: "userId", label: "User", type: "link", link: "User", required: true }],
			},
			{ key: "collectProgress", label: "Collect Progress", type: "check", section: "Monitor Progress" },
			{
				key: "frequency",
				label: "Frequency To Collect Progress",
				type: "select",
				options: ["Daily", "Weekly"],
				default: "Daily",
				section: "Monitor Progress",
			},
			{ key: "message", label: "Message", type: "text", section: "Monitor Progress" },
		],
		actions: ProjectMasterActions,
	},
	{
		doctype: "Task",
		label: "Task",
		icon: "lucide-list-checks",
		description: "Pieces of a project's work, with their dependencies and progress.",
		titleField: "subject",
		columns: [
			{ key: "subject", label: "Subject" },
			{ key: "project", label: "Project" },
			{ key: "status", label: "Status" },
		],
		filters: [
			{ key: "subject", label: "Subject" },
			{ key: "project", label: "Project" },
			{ key: "status", label: "Status" },
		],
		fields: [
			{ key: "subject", label: "Subject", type: "data", required: true },
			{ key: "projectId", label: "Project", type: "link", link: "Project" },
			{ key: "status", label: "Status", type: "select", options: TASK_STATUSES, default: "Open" },
			{
				key: "priority",
				label: "Priority",
				type: "select",
				options: ["Low", "Medium", "High", "Urgent"],
				default: "Medium",
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
			{ key: "parentTaskId", label: "Parent Task", type: "link", link: "Task", pick: group },
			{ key: "taskTypeId", label: "Type", type: "link", link: "Task Type" },
			{ key: "expStartDate", label: "Expected Start Date", type: "date", section: "Timeline" },
			{ key: "expEndDate", label: "Expected End Date", type: "date", section: "Timeline" },
			{ key: "expectedTime", label: "Expected Time (in hours)", type: "decimal", section: "Timeline" },
			{ key: "progress", label: "% Progress", type: "decimal", section: "Timeline" },
			{ key: "taskWeight", label: "Weight", type: "decimal", section: "Timeline" },
			{ key: "completedOn", label: "Completed On", type: "date", section: "Timeline" },
			{ key: "overdue", label: "Overdue", type: "check", readOnly: true, section: "Timeline" },
			{
				key: "actualTime",
				label: "Actual Time in Hours",
				type: "decimal",
				readOnly: true,
				section: "Timeline",
			},
			{
				key: "dependsOn",
				label: "Depends On",
				type: "table",
				section: "Dependencies",
				columns: [{ key: "taskId", label: "Task", type: "link", link: "Task", required: true }],
			},
			{ key: "description", label: "Description", type: "text", section: "Description" },
		],
	},
	{
		doctype: "Activity Type",
		label: "Activity Type",
		icon: "lucide-briefcase",
		description: "Kinds of work logged on timesheets, with their default hourly rates.",
		nameField: "activityType",
		columns: [
			{ key: "name", label: "Activity Type" },
			{ key: "costingRate", label: "Costing Rate" },
			{ key: "billingRate", label: "Billing Rate" },
		],
		filters: [{ key: "name", label: "Activity Type" }],
		fields: [
			{ key: "activityType", label: "Activity Type", type: "data", required: true },
			{ key: "costingRate", label: "Default Costing Rate", type: "decimal" },
			{ key: "billingRate", label: "Default Billing Rate", type: "decimal" },
			{ key: "disabled", label: "Disabled", type: "check" },
		],
	},
	{
		doctype: "Activity Cost",
		label: "Activity Cost",
		icon: "lucide-badge-dollar-sign",
		description: "An employee's hourly rates for an activity, or the activity's default ones.",
		columns: [
			{ key: "activityType", label: "Activity Type" },
			{ key: "employee", label: "Employee" },
			{ key: "costingRate", label: "Costing Rate" },
			{ key: "billingRate", label: "Billing Rate" },
		],
		filters: [{ key: "activityType", label: "Activity Type" }],
		fields: [
			{ key: "activityTypeId", label: "Activity Type", type: "link", link: "Activity Type", required: true },
			{ key: "employeeId", label: "Employee", type: "link", link: "Employee" },
			{ key: "costingRate", label: "Costing Rate", type: "decimal" },
			{ key: "billingRate", label: "Billing Rate", type: "decimal" },
		],
	},
	{
		doctype: "Location",
		label: "Location",
		icon: "lucide-map-pin",
		description: "Where your assets are, in a tree.",
		parentField: "parentLocationId",
		nameField: "locationName",
		columns: [
			{ key: "name", label: "Location" },
			{ key: "parentLocation", label: "Parent" },
		],
		filters: [{ key: "name", label: "Location" }, yesNo("isGroup", "Is Group")],
		fields: [
			{ key: "locationName", label: "Location Name", type: "data", required: true },
			{
				key: "parentLocationId",
				label: "Parent Location",
				type: "link",
				link: "Location",
				pick: group,
				required: true,
				default: "All Locations",
			},
			{ key: "isGroup", label: "Is Group", type: "check" },
		],
	},
	{
		doctype: "Employee",
		label: "Employee",
		icon: "lucide-id-card",
		description: "People assets are issued to.",
		columns: [
			{ key: "name", label: "Full Name" },
			{ key: "designation", label: "Designation" },
			{ key: "status", label: "Status" },
		],
		filters: [{ key: "name", label: "Full Name" }],
		fields: [
			{ key: "firstName", label: "First Name", type: "data", required: true },
			{ key: "lastName", label: "Last Name", type: "data" },
			{
				key: "status",
				label: "Status",
				type: "select",
				options: ["Active", "Inactive", "Left"],
				default: "Active",
			},
			{ key: "designation", label: "Designation", type: "data" },
			{ key: "userId", label: "User", type: "link", link: "User" },
		],
	},
	{
		doctype: "Asset Maintenance Team",
		label: "Asset Maintenance Team",
		icon: "lucide-users-round",
		description: "The users who look after your assets.",
		nameField: "maintenanceTeamName",
		columns: [
			{ key: "name", label: "Team" },
			{ key: "maintenanceManager", label: "Maintenance Manager" },
		],
		fields: [
			{ key: "maintenanceTeamName", label: "Maintenance Team Name", type: "data", required: true },
			{ key: "maintenanceManagerId", label: "Maintenance Manager", type: "link", link: "User" },
			{
				key: "members",
				label: "Team Members",
				type: "table",
				section: "Team",
				columns: [
					{ key: "userId", label: "User", type: "link", link: "User", required: true },
					{ key: "roleId", label: "Maintenance Role", type: "link", link: "Role", required: true },
				],
			},
		],
	},
	{
		doctype: "Asset Maintenance",
		label: "Asset Maintenance",
		icon: "lucide-calendar-check",
		description: "Recurring maintenance tasks for an asset, each assigned to a member of its team.",
		columns: [
			{ key: "name", label: "Asset" },
			{ key: "assetMaintenanceTeam", label: "Maintenance Team" },
		],
		fields: [
			{ key: "assetId", label: "Asset", type: "link", link: "Asset", required: true, createOnly: true },
			{
				key: "assetMaintenanceTeamId",
				label: "Maintenance Team",
				type: "link",
				link: "Asset Maintenance Team",
				required: true,
			},
			{
				key: "tasks",
				label: "Maintenance Tasks",
				type: "table",
				section: "Tasks",
				columns: [
					{ key: "maintenanceTask", label: "Task", type: "data", required: true },
					{
						key: "maintenanceType",
						label: "Type",
						type: "select",
						options: ["Preventive Maintenance", "Calibration"],
						default: "Preventive Maintenance",
					},
					{
						key: "periodicity",
						label: "Periodicity",
						type: "select",
						options: MAINTENANCE_PERIODICITIES,
						required: true,
						default: "Monthly",
					},
					{ key: "startDate", label: "Start Date", type: "date", required: true },
					{ key: "endDate", label: "End Date", type: "date" },
					{ key: "assignToId", label: "Assign To", type: "link", link: "User", required: true },
					{ key: "nextDueDate", label: "Next Due Date", type: "date" },
					{
						key: "maintenanceStatus",
						label: "Status",
						type: "select",
						options: ["Planned", "Overdue", "Cancelled"],
						default: "Planned",
					},
				],
			},
		],
	},
	{
		doctype: "Quality Inspection Parameter",
		label: "Quality Inspection Parameter",
		icon: "lucide-ruler",
		description: "Something an inspection measures or checks, such as length or finish.",
		nameField: "parameter",
		columns: [{ key: "name", label: "Parameter" }],
		filters: [{ key: "name", label: "Parameter" }],
		fields: [
			{ key: "parameter", label: "Parameter", type: "data", required: true },
			{ key: "description", label: "Description", type: "text" },
		],
	},
	{
		doctype: "Quality Inspection Template",
		label: "Quality Inspection Template",
		icon: "lucide-clipboard-check",
		description: "The parameters an item's inspections check, with the range or value each must meet.",
		nameField: "templateName",
		columns: [{ key: "name", label: "Template" }],
		filters: [{ key: "name", label: "Template" }],
		fields: [
			{ key: "templateName", label: "Template Name", type: "data", required: true },
			{
				key: "parameters",
				label: "Parameters",
				type: "table",
				section: "Parameters",
				columns: [
					{
						key: "parameterId",
						label: "Parameter",
						type: "link",
						link: "Quality Inspection Parameter",
						required: true,
					},
					{ key: "numeric", label: "Numeric", type: "check", default: true },
					{ key: "minValue", label: "Minimum Value", type: "data" },
					{ key: "maxValue", label: "Maximum Value", type: "data" },
					{ key: "value", label: "Value", type: "data" },
				],
			},
		],
	},
	{
		doctype: "Putaway Rule",
		label: "Putaway Rule",
		icon: "lucide-arrow-down-to-line",
		description: "How much of an item a warehouse holds, and in which order receipts fill the warehouses.",
		columns: [
			{ key: "item", label: "Item" },
			{ key: "warehouse", label: "Warehouse" },
			{ key: "capacity", label: "Capacity" },
			{ key: "freeSpace", label: "Free Space" },
			{ key: "priority", label: "Priority" },
		],
		filters: [
			{ key: "item", label: "Item" },
			{ key: "warehouse", label: "Warehouse" },
		],
		fields: [
			{ key: "itemId", label: "Item", type: "link", link: "Item", required: true },
			{ key: "warehouseId", label: "Warehouse", type: "link", link: "Warehouse", pick: leaf, required: true },
			{ key: "capacity", label: "Capacity", type: "decimal", required: true },
			{ key: "uomId", label: "UOM", type: "link", link: "UOM" },
			{ key: "priority", label: "Priority", type: "int", default: 1 },
			{ key: "disable", label: "Disable", type: "check" },
			{ key: "stockCapacity", label: "Capacity in Stock UOM", type: "decimal", readOnly: true },
			{ key: "freeSpace", label: "Free Space", type: "decimal", readOnly: true },
		],
	},
	{
		doctype: "Payment Term",
		label: "Payment Term",
		icon: "lucide-calendar-clock",
		description: "A share of an invoice and when it falls due, with any early payment discount.",
		nameField: "paymentTermName",
		columns: [
			{ key: "name", label: "Payment Term" },
			{ key: "invoicePortion", label: "Invoice Portion" },
			{ key: "creditDays", label: "Credit Days" },
		],
		filters: [{ key: "name", label: "Payment Term" }],
		fields: [
			{ key: "paymentTermName", label: "Payment Term Name", type: "data", required: true },
			{ key: "description", label: "Description", type: "text" },
			{ key: "invoicePortion", label: "Invoice Portion (%)", type: "decimal" },
			{
				key: "dueDateBasedOn",
				label: "Due Date Based On",
				type: "select",
				options: DUE_DATE_BASES,
				default: "Day(s) after invoice date",
			},
			{ key: "creditDays", label: "Credit Days", type: "int" },
			{ key: "creditMonths", label: "Credit Months", type: "int" },
			{
				key: "discountType",
				label: "Discount Type",
				type: "select",
				options: DISCOUNT_TYPES,
				default: "Percentage",
			},
			{ key: "discount", label: "Discount", type: "decimal" },
			{
				key: "discountValidityBasedOn",
				label: "Discount Validity Based On",
				type: "select",
				options: DUE_DATE_BASES,
				default: "Day(s) after invoice date",
			},
			{ key: "discountValidity", label: "Discount Validity", type: "int" },
		],
	},
	{
		doctype: "Payment Terms Template",
		label: "Payment Terms Template",
		icon: "lucide-calendar-range",
		description: "The terms a quotation, order or invoice is paid in, adding up to 100%.",
		nameField: "templateName",
		columns: [{ key: "name", label: "Template" }],
		filters: [{ key: "name", label: "Template" }],
		fields: [
			{ key: "templateName", label: "Template Name", type: "data", required: true },
			{
				key: "allocatePaymentBasedOnPaymentTerms",
				label: "Allocate Payment Based On Payment Terms",
				type: "check",
			},
			{
				key: "terms",
				label: "Payment Terms",
				type: "table",
				section: "Payment Terms",
				columns: [
					{ key: "paymentTermId", label: "Payment Term", type: "link", link: "Payment Term" },
					{ key: "description", label: "Description", type: "data" },
					{ key: "invoicePortion", label: "Invoice Portion (%)", type: "decimal" },
					{
						key: "dueDateBasedOn",
						label: "Due Date Based On",
						type: "select",
						options: DUE_DATE_BASES,
						default: "Day(s) after invoice date",
					},
					{ key: "creditDays", label: "Credit Days", type: "int" },
					{ key: "creditMonths", label: "Credit Months", type: "int" },
					{
						key: "discountType",
						label: "Discount Type",
						type: "select",
						options: DISCOUNT_TYPES,
						default: "Percentage",
					},
					{ key: "discount", label: "Discount", type: "decimal" },
					{
						key: "discountValidityBasedOn",
						label: "Discount Validity Based On",
						type: "select",
						options: DUE_DATE_BASES,
						default: "Day(s) after invoice date",
					},
					{ key: "discountValidity", label: "Discount Validity", type: "int" },
				],
			},
		],
	},
	{
		doctype: "Bank",
		label: "Bank",
		icon: "lucide-landmark",
		description: "A bank the company keeps accounts with.",
		nameField: "bankName",
		columns: [{ key: "name", label: "Bank" }],
		filters: [{ key: "name", label: "Bank" }],
		fields: [
			{ key: "bankName", label: "Bank Name", type: "data", required: true },
			{ key: "swiftNumber", label: "SWIFT Number", type: "data" },
		],
	},
	{
		doctype: "Bank Account",
		label: "Bank Account",
		icon: "lucide-wallet",
		description: "A company bank account and the ledger account it posts to.",
		nameField: "accountName",
		columns: [
			{ key: "name", label: "Bank Account" },
			{ key: "bank", label: "Bank" },
			{ key: "account", label: "Account" },
		],
		filters: [{ key: "name", label: "Bank Account" }],
		fields: [
			{ key: "accountName", label: "Account Name", type: "data", required: true },
			{ key: "bankId", label: "Bank", type: "link", link: "Bank", required: true },
			{
				key: "accountId",
				label: "Company Account",
				type: "link",
				link: "Account",
				pick: (option) => leaf(option) && option.accountType === "Bank",
				required: true,
			},
			{ key: "bankAccountNo", label: "Bank Account No", type: "data" },
			{ key: "iban", label: "IBAN", type: "data" },
			{ key: "isDefault", label: "Is Default", type: "check" },
			{ key: "disabled", label: "Disabled", type: "check" },
		],
	},
	{
		doctype: "Project Type",
		label: "Project Type",
		icon: "lucide-shapes",
		description: "A kind of project, such as Internal or External.",
		nameField: "projectType",
		columns: [{ key: "name", label: "Project Type" }],
		filters: [{ key: "name", label: "Project Type" }],
		fields: [
			{ key: "projectType", label: "Project Type", type: "data", required: true },
			{ key: "description", label: "Description", type: "text" },
		],
	},
	{
		doctype: "Task Type",
		label: "Task Type",
		icon: "lucide-tag",
		description: "A kind of task, and the weight its tasks take.",
		nameField: "taskType",
		columns: [
			{ key: "name", label: "Task Type" },
			{ key: "weight", label: "Weight" },
		],
		filters: [{ key: "name", label: "Task Type" }],
		fields: [
			{ key: "taskType", label: "Task Type", type: "data", required: true },
			{ key: "weight", label: "Weight", type: "decimal" },
			{ key: "description", label: "Description", type: "text" },
		],
	},
	{
		doctype: "Project Template",
		label: "Project Template",
		icon: "lucide-layout-template",
		description: "The tasks a new project starts with, dated from its expected start.",
		nameField: "templateName",
		columns: [{ key: "name", label: "Template" }],
		filters: [{ key: "name", label: "Template" }],
		fields: [
			{ key: "templateName", label: "Template Name", type: "data", required: true },
			{ key: "projectTypeId", label: "Project Type", type: "link", link: "Project Type" },
			{
				key: "tasks",
				label: "Tasks",
				type: "table",
				section: "Tasks",
				columns: [
					{ key: "subject", label: "Subject", type: "data", required: true },
					{ key: "start", label: "Begin On (Days)", type: "int" },
					{ key: "duration", label: "Duration (Days)", type: "int" },
					{ key: "taskWeight", label: "Weight", type: "decimal" },
					{ key: "taskTypeId", label: "Type", type: "link", link: "Task Type" },
					{ key: "dependsOnRow", label: "Depends On Row", type: "int" },
				],
			},
		],
	},
	{
		doctype: "Project Update",
		label: "Project Update",
		icon: "lucide-message-square-text",
		description: "What each of a project's users reports on a date.",
		columns: [
			{ key: "name", label: "Project Update" },
			{ key: "project", label: "Project" },
			{ key: "date", label: "Date" },
		],
		filters: [{ key: "project", label: "Project" }],
		fields: [
			{ key: "projectId", label: "Project", type: "link", link: "Project", required: true },
			{ key: "date", label: "Date", type: "date", required: true },
			{
				key: "users",
				label: "Users",
				type: "table",
				section: "Progress",
				columns: [
					{ key: "userId", label: "User", type: "link", link: "User", required: true },
					{ key: "progress", label: "Progress", type: "text" },
				],
			},
		],
	},
	{
		doctype: "Item Alternative",
		label: "Item Alternative",
		icon: "lucide-replace",
		description: "An item that can stand in for another in manufacturing, where the BOM allows it.",
		columns: [
			{ key: "item", label: "Item" },
			{ key: "alternativeItem", label: "Alternative Item" },
		],
		filters: [{ key: "name", label: "Item Alternative" }],
		fields: [
			{ key: "itemId", label: "Item", type: "link", link: "Item", pick: enabled, required: true },
			{
				key: "alternativeItemId",
				label: "Alternative Item",
				type: "link",
				link: "Item",
				pick: enabled,
				required: true,
			},
			{ key: "twoWay", label: "Two-way", type: "check" },
		],
	},
	{
		doctype: "Expense Claim Type",
		label: "Expense Claim Type",
		icon: "lucide-receipt",
		description: "An expense employees claim, and the account it posts to.",
		nameField: "expenseType",
		columns: [
			{ key: "name", label: "Expense Claim Type" },
			{ key: "defaultAccount", label: "Default Account" },
		],
		filters: [{ key: "name", label: "Expense Claim Type" }],
		fields: [
			{ key: "expenseType", label: "Expense Claim Type", type: "data", required: true },
			{
				key: "defaultAccountId",
				label: "Default Account",
				type: "link",
				link: "Account",
				pick: leaf,
				required: true,
			},
			{ key: "description", label: "Description", type: "text" },
		],
	},
	{
		doctype: "Workflow State",
		label: "Workflow State",
		icon: "lucide-circle-dot",
		description: "A state a document can be in under a workflow, such as Pending Approval.",
		nameField: "workflowStateName",
		columns: [
			{ key: "name", label: "State" },
			{ key: "style", label: "Style" },
		],
		filters: [{ key: "name", label: "State" }],
		fields: [
			{ key: "workflowStateName", label: "State", type: "data", required: true },
			{ key: "style", label: "Style", type: "select", options: WORKFLOW_STATE_STYLES },
		],
	},
	{
		doctype: "Workflow Action",
		label: "Workflow Action",
		icon: "lucide-mouse-pointer-click",
		description: "An action that moves a document between workflow states, such as Approve.",
		nameField: "workflowActionName",
		columns: [{ key: "name", label: "Action" }],
		filters: [{ key: "name", label: "Action" }],
		fields: [{ key: "workflowActionName", label: "Action", type: "data", required: true }],
	},
	{
		doctype: "Workflow",
		label: "Workflow",
		icon: "lucide-workflow",
		description:
			"The states a document moves through and who may move it. One workflow per document type is active.",
		nameField: "workflowName",
		columns: [
			{ key: "name", label: "Workflow" },
			{ key: "documentType", label: "Document Type" },
			{ key: "isActive", label: "Active" },
		],
		filters: [
			{ key: "name", label: "Workflow" },
			{ key: "documentType", label: "Document Type" },
		],
		fields: [
			{ key: "workflowName", label: "Workflow Name", type: "data", required: true },
			{
				key: "documentType",
				label: "Document Type",
				type: "select",
				options: Object.keys(documentPayloadSchemas).sort(),
				required: true,
			},
			{ key: "isActive", label: "Is Active", type: "check" },
			{ key: "sendEmailAlert", label: "Send Email Alert", type: "check" },
			{
				key: "states",
				label: "States",
				type: "table",
				section: "States",
				columns: [
					{ key: "stateId", label: "State", type: "link", link: "Workflow State", required: true },
					{
						key: "docStatus",
						label: "Doc Status (0 Draft, 1 Submitted, 2 Cancelled)",
						type: "select",
						options: WORKFLOW_DOCSTATUSES.map(String),
						default: "0",
						required: true,
					},
					{
						key: "allowEditRoleId",
						label: "Only Allow Edit For",
						type: "link",
						link: "Role",
						required: true,
					},
					{ key: "sendEmail", label: "Send Email On State", type: "check", default: true },
					{ key: "message", label: "Message", type: "data" },
				],
			},
			{
				key: "transitions",
				label: "Transitions",
				type: "table",
				section: "Transition Rules",
				columns: [
					{ key: "stateId", label: "State", type: "link", link: "Workflow State", required: true },
					{ key: "actionId", label: "Action", type: "link", link: "Workflow Action", required: true },
					{ key: "nextStateId", label: "Next State", type: "link", link: "Workflow State", required: true },
					{ key: "allowedRoleId", label: "Allowed", type: "link", link: "Role", required: true },
					{ key: "allowSelfApproval", label: "Allow Self Approval", type: "check", default: true },
					{ key: "conditionField", label: "Condition Field", type: "data" },
					{ key: "conditionOperator", label: "Operator", type: "select", options: WORKFLOW_OPERATORS },
					{ key: "conditionValue", label: "Value", type: "data" },
				],
			},
		],
	},
	{
		doctype: "User Permission",
		label: "User Permission",
		icon: "lucide-user-lock",
		description:
			"A record a user may work with. A user with user permissions on a doctype sees and uses only those records, and the documents that link to them.",
		titleField: "value",
		columns: [
			{ key: "user", label: "User" },
			{ key: "allow", label: "Allow" },
			{ key: "value", label: "For Value" },
			{ key: "applicableFor", label: "Applicable For" },
			{ key: "isDefault", label: "Is Default" },
		],
		filters: [
			{ key: "allow", label: "Allow" },
			{ key: "applicableFor", label: "Applicable For" },
		],
		fields: [
			{ key: "userId", label: "User", type: "link", link: "User", required: true },
			{
				key: "allow",
				label: "Allow",
				type: "select",
				options: Object.keys(MASTER_DOCTYPES).sort(),
				required: true,
			},
			{ key: "forValue", label: "For Value", type: "link", linkBy: "allow", required: true },
			{ key: "isDefault", label: "Is Default", type: "check" },
			{
				key: "applicableFor",
				label: "Applicable For (empty: every doctype)",
				type: "select",
				options: [...Object.keys(MASTER_DOCTYPES), ...Object.keys(documentPayloadSchemas)].sort(),
			},
			{ key: "hideDescendants", label: "Hide Descendants", type: "check" },
		],
	},
	{
		doctype: "Custom Field",
		label: "Custom Field",
		icon: "lucide-text-cursor-input",
		description:
			"A field added to a standard form. Its values are saved with each record; Link fields hold the linked record's id.",
		columns: [
			{ key: "doctype", label: "Document Type" },
			{ key: "label", label: "Label" },
			{ key: "fieldtype", label: "Type" },
			{ key: "reqd", label: "Mandatory" },
		],
		filters: [
			{ key: "doctype", label: "Document Type" },
			{ key: "fieldtype", label: "Type" },
		],
		fields: [
			{
				key: "doctype",
				label: "Document Type",
				type: "select",
				options: [
					...Object.entries(MASTER_DOCTYPES)
						.filter(([, meta]) => meta.resource !== "core")
						.map(([doctype]) => doctype),
					...Object.keys(documentPayloadSchemas),
				].sort(),
				required: true,
				createOnly: true,
			},
			{ key: "label", label: "Label", type: "data", required: true },
			{ key: "fieldname", label: "Fieldname (empty: from the label)", type: "data", createOnly: true },
			{
				key: "fieldtype",
				label: "Type",
				type: "select",
				options: FIELD_TYPES.filter((type) => type !== "Table"),
				required: true,
				default: "Data",
			},
			{ key: "options", label: "Options (Select: one per line; Link: the doctype)", type: "text" },
			{ key: "insertAfter", label: "Insert After (a field's key)", type: "data" },
			{ key: "default", label: "Default", type: "data" },
			{ key: "description", label: "Description", type: "data" },
			{ key: "reqd", label: "Mandatory", type: "check", section: "Properties" },
			{ key: "hidden", label: "Hidden", type: "check", section: "Properties" },
			{ key: "readOnly", label: "Read Only", type: "check", section: "Properties" },
			{ key: "inListView", label: "In List View", type: "check", section: "Properties" },
			{ key: "idx", label: "Order", type: "int", section: "Properties", default: "0" },
		],
	},
	{
		doctype: "Custom DocType",
		label: "Custom DocType",
		icon: "lucide-file-cog",
		description:
			"A document type of your own: its fields, whether it is submitted, and who may use it (its module). Its records are under Custom Documents.",
		nameField: "docTypeName",
		columns: [
			{ key: "name", label: "Name" },
			{ key: "module", label: "Module" },
			{ key: "isSubmittable", label: "Is Submittable" },
			{ key: "isChildTable", label: "Is Child Table" },
		],
		fields: [
			{ key: "docTypeName", label: "Name", type: "data", required: true, createOnly: true },
			{
				key: "module",
				label: "Module",
				type: "select",
				options: RESOURCES.filter((resource) => resource !== "core"),
				required: true,
				default: "setup",
			},
			{ key: "namingSeries", label: "Naming Series (such as BOOK)", type: "data" },
			{ key: "isSubmittable", label: "Is Submittable", type: "check" },
			{ key: "isChildTable", label: "Is Child Table", type: "check" },
			{ key: "description", label: "Description", type: "text" },
			{
				key: "fields",
				label: "Fields",
				type: "table",
				section: "Fields",
				columns: [
					{ key: "label", label: "Label", type: "data", required: true },
					{ key: "fieldname", label: "Fieldname", type: "data" },
					{ key: "fieldtype", label: "Type", type: "select", options: FIELD_TYPES, default: "Data" },
					{ key: "options", label: "Options", type: "text" },
					{ key: "reqd", label: "Mandatory", type: "check" },
					{ key: "inListView", label: "In List View", type: "check" },
					{ key: "default", label: "Default", type: "data" },
				],
			},
		],
	},
	{
		doctype: "Notification",
		label: "Notification",
		icon: "lucide-bell-ring",
		description:
			"An email or bell alert when a record is created, saved, submitted, cancelled, changes a field, or nears a date. Subject and message take {{ doc.field }}.",
		nameField: "notificationName",
		columns: [
			{ key: "name", label: "Notification" },
			{ key: "documentType", label: "Document Type" },
			{ key: "event", label: "Event" },
			{ key: "channel", label: "Channel" },
			{ key: "enabled", label: "Enabled" },
		],
		filters: [
			{ key: "documentType", label: "Document Type" },
			{ key: "event", label: "Event" },
		],
		fields: [
			{ key: "notificationName", label: "Name", type: "data", required: true },
			{
				key: "documentType",
				label: "Document Type",
				type: "select",
				options: [
					...Object.entries(MASTER_DOCTYPES)
						.filter(([, meta]) => meta.resource !== "core")
						.map(([doctype]) => doctype),
					...Object.keys(documentPayloadSchemas),
				].sort(),
				required: true,
			},
			{ key: "event", label: "Send Alert On", type: "select", options: NOTIFICATION_EVENTS, required: true },
			{ key: "channel", label: "Channel", type: "select", options: NOTIFICATION_CHANNELS, default: "Email" },
			{ key: "enabled", label: "Enabled", type: "check", default: true },
			{ key: "valueChanged", label: "Value Changed (field, for Value Change)", type: "data" },
			{ key: "dateField", label: "Date Field (for Days Before / After)", type: "data" },
			{ key: "days", label: "Days Before or After", type: "int" },
			{ key: "conditionField", label: "Condition Field", type: "data", section: "Condition" },
			{ key: "conditionOperator", label: "Operator", type: "select", options: WORKFLOW_OPERATORS },
			{ key: "conditionValue", label: "Value", type: "data" },
			{ key: "subject", label: "Subject", type: "data", required: true, section: "Message" },
			{ key: "message", label: "Message", type: "text" },
			{
				key: "recipients",
				label: "Recipients",
				type: "table",
				section: "Recipients",
				columns: [
					{ key: "receiverByField", label: "Document Field (owner, or a user / email field)", type: "data" },
					{ key: "receiverByRoleId", label: "Role", type: "link", link: "Role" },
					{ key: "email", label: "Email", type: "data" },
				],
			},
		],
	},
];

export const MASTERS: MasterDefinition[] = DEFINITIONS.map((definition) => ({
	...definition,
	resource: MASTER_DOCTYPES[definition.doctype].resource,
	path: `/desk/${MASTER_DOCTYPES[definition.doctype].slug}`,
}));

export const masterFor = (doctype: string) => MASTERS.find((definition) => definition.doctype === doctype);

// A blank row for a new form or a new table line, from the fields' defaults.
export function blank(fields: Field[]): Record<string, unknown> {
	const row: Record<string, unknown> = {};
	for (const field of fields) {
		if (field.readOnly) continue;
		row[field.key] = field.default ?? (field.type === "check" ? false : field.type === "table" ? [] : "");
	}
	return row;
}

// The body the API expects: blanks become null, the table lines are cleaned the same way, read-only fields are left
// out, and fields that only apply to a new row are dropped when editing.
export function toBody(
	fields: Field[],
	values: Record<string, unknown>,
	isNew: boolean,
): Record<string, unknown> {
	const body: Record<string, unknown> = {};
	for (const field of fields) {
		// Fixed fields keep their saved value; the API fills them in on an update.
		if (field.readOnly || ((field.newOnly || field.createOnly) && !isNew)) continue;
		const value = values[field.key];
		if (field.type === "table") {
			// A row the API sent with its id (a maintenance task) keeps it, so links to the row hold.
			body[field.key] = ((value as Record<string, unknown>[] | undefined) ?? []).map((line) => ({
				...(line.id ? { id: line.id } : {}),
				...toBody(field.columns ?? [], line, true),
			}));
		} else if (field.type === "int") {
			body[field.key] = value === "" || value == null ? null : Number(value);
		} else if (field.type === "check") {
			body[field.key] = Boolean(value);
		} else {
			body[field.key] = value === "" || value === undefined ? null : value;
		}
	}
	return body;
}
