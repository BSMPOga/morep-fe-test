import { CHARGE_TYPES, computeTotals, type BuyingDoctype, type TotalsTax } from "../../shared";
import type { MasterOption } from "../masters/masters.api";
import { currencyCodes, type Field } from "../masters/definitions";

// How the buying forms lay out their fields. The API holds every rule; the totals shown while editing come from the
// same engine the API stores them with.

export const enabled = (option: MasterOption) => !option.disabled && option.enabled !== false;
export const leaf = (option: MasterOption) => !option.isGroup && enabled(option);
export const today = () => new Date().toISOString().slice(0, 10);

const supplier: Field = {
	key: "supplierId",
	label: "Supplier",
	type: "link",
	link: "Supplier",
	pick: enabled,
	required: true,
};
export const currency: Field = {
	key: "currency",
	label: "Currency",
	type: "select",
	options: currencyCodes,
	section: "Currency and Price List",
};
export const exchangeRate: Field = {
	key: "conversionRate",
	label: "Exchange Rate",
	type: "decimal",
	section: "Currency and Price List",
};
const priceList: Field = {
	key: "buyingPriceListId",
	label: "Price List",
	type: "link",
	link: "Price List",
	pick: (option) => enabled(option) && Boolean(option.buying),
	section: "Currency and Price List",
};
export const setWarehouse: Field = {
	key: "setWarehouseId",
	label: "Set Target Warehouse",
	type: "link",
	link: "Warehouse",
	pick: leaf,
	section: "Items",
};
const taxTemplate: Field = {
	key: "taxesAndChargesTemplateId",
	label: "Purchase Taxes and Charges Template",
	type: "link",
	link: "Purchase Taxes and Charges Template",
	pick: enabled,
	section: "Taxes and Charges",
};
export const rounding: Field = {
	key: "disableRoundedTotal",
	label: "Disable Rounded Total",
	type: "check",
	section: "Totals",
};
export const remarks: Field = { key: "remarks", label: "Remarks", type: "text", section: "More Info" };

export const itemColumn: Field = {
	key: "itemId",
	label: "Item",
	type: "link",
	link: "Item",
	pick: enabled,
	required: true,
};
export const qtyColumn: Field = {
	key: "qty",
	label: "Quantity",
	type: "decimal",
	required: true,
	default: "1",
};
export const uomColumn: Field = { key: "uomId", label: "UOM", type: "link", link: "UOM", pick: enabled };
export const rateColumn: Field = { key: "rate", label: "Rate", type: "decimal" };
export const warehouseColumn: Field = {
	key: "warehouseId",
	label: "Warehouse",
	type: "link",
	link: "Warehouse",
	pick: leaf,
};
export const amountColumn: Field = { key: "amount", label: "Amount", type: "decimal", readOnly: true };

export const TAX_COLUMNS: Field[] = [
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
	{
		key: "category",
		label: "Consider Tax or Charge for",
		type: "select",
		options: ["Total", "Valuation", "Valuation and Total"],
		default: "Total",
	},
	{ key: "addDeductTax", label: "Add or Deduct", type: "select", options: ["Add", "Deduct"], default: "Add" },
];

export interface BuyingForm {
	header: Field[];
	// The header field holding the price list the item details use.
	priceListField?: string;
	// Tables, each with its columns; "items" and "taxes" drive the totals.
	tables: { key: string; label: string; columns: Field[]; readOnly?: boolean }[];
	priced: boolean;
	// A new document's starting body.
	defaults: () => Record<string, unknown>;
}

// A quotation's, order's or invoice's payment terms: a template (blank: the party's) and the schedule it makes, or
// one typed by hand. An invoice's schedule shows what is paid and outstanding on each term.
export function withPaymentTerms(form: BuyingForm, invoice = false): BuyingForm {
	return {
		...form,
		header: [
			...form.header,
			{
				key: "paymentTermsTemplateId",
				label: "Payment Terms Template",
				type: "link",
				link: "Payment Terms Template",
				section: "Payment Terms",
			},
		],
		tables: [
			...form.tables,
			{
				key: "paymentSchedule",
				label: "Payment Schedule",
				columns: [
					{ key: "paymentTermId", label: "Payment Term", type: "link", link: "Payment Term" },
					{ key: "dueDate", label: "Due Date", type: "date" },
					{ key: "invoicePortion", label: "Invoice Portion", type: "decimal" },
					{ key: "paymentAmount", label: "Payment Amount", type: "decimal" },
					...(invoice
						? ([
								{ key: "paidAmount", label: "Paid", type: "decimal", readOnly: true },
								{ key: "outstanding", label: "Outstanding", type: "decimal", readOnly: true },
							] as Field[])
						: []),
				],
			},
		],
	};
}

export const priced = (
	extraItems: Field[],
	header: Field[],
	dates: () => Record<string, unknown>,
): BuyingForm => ({
	header: [...header, currency, exchangeRate, priceList, setWarehouse, taxTemplate, rounding, remarks],
	tables: [
		{
			key: "items",
			label: "Items",
			columns: [itemColumn, qtyColumn, uomColumn, rateColumn, warehouseColumn, ...extraItems, amountColumn],
		},
		{ key: "taxes", label: "Purchase Taxes and Charges", columns: TAX_COLUMNS },
	],
	priced: true,
	priceListField: "buyingPriceListId",
	defaults: () => ({ ...dates(), items: [], taxes: [], disableRoundedTotal: false }),
});

export const supplierField = supplier;

export const BUYING_FORMS: Record<BuyingDoctype, BuyingForm> = {
	"Request for Quotation": {
		header: [
			{ key: "transactionDate", label: "Date", type: "date", required: true },
			{ key: "scheduleDate", label: "Required By", type: "date" },
			{ key: "messageForSupplier", label: "Message for Supplier", type: "text", section: "More Info" },
		],
		tables: [
			{
				key: "suppliers",
				label: "Suppliers",
				columns: [
					supplier,
					{ key: "email", label: "Email", type: "data" },
					{ key: "sendEmail", label: "Send Email", type: "check", default: true },
					{ key: "quoteStatus", label: "Quote Status", type: "data", readOnly: true },
				],
			},
			{
				key: "items",
				label: "Items",
				columns: [
					itemColumn,
					qtyColumn,
					uomColumn,
					warehouseColumn,
					{ key: "scheduleDate", label: "Required By", type: "date" },
				],
			},
		],
		priced: false,
		defaults: () => ({ transactionDate: today(), suppliers: [], items: [] }),
	},
	"Supplier Quotation": priced(
		[],
		[
			supplier,
			{ key: "transactionDate", label: "Date", type: "date", required: true },
			{ key: "validTill", label: "Valid Till", type: "date" },
			{ key: "quotationNumber", label: "Quotation Number", type: "data" },
		],
		() => ({ transactionDate: today() }),
	),
	"Purchase Order": withPaymentTerms(
		priced(
			[{ key: "scheduleDate", label: "Required By", type: "date" }],
			[
				supplier,
				{ key: "transactionDate", label: "Date", type: "date", required: true },
				{ key: "scheduleDate", label: "Required By", type: "date", required: true },
			],
			() => ({ transactionDate: today(), scheduleDate: today() }),
		),
	),
	"Purchase Invoice": withPaymentTerms(
		priced(
			[
				{ key: "expenseAccountId", label: "Expense Account", type: "link", link: "Account", pick: leaf },
				{ key: "projectId", label: "Project", type: "link", link: "Project" },
			],
			[
				supplier,
				{ key: "postingDate", label: "Posting Date", type: "date", required: true },
				{ key: "dueDate", label: "Due Date", type: "date" },
				{ key: "billNo", label: "Supplier Invoice No", type: "data" },
				{ key: "billDate", label: "Supplier Invoice Date", type: "date" },
				{ key: "updateStock", label: "Update Stock", type: "check" },
				{ key: "isReturn", label: "Is Return (Debit Note)", type: "check", readOnly: true },
			],
			() => ({ postingDate: today(), updateStock: false }),
		),
		true,
	),
};

// The totals while editing: amounts, taxes and the grand and rounded totals, as the API will store them (item tax
// templates apply on save).
export function liveTotals(body: Record<string, unknown>) {
	const items = (body.items as Record<string, unknown>[] | undefined) ?? [];
	const taxes = (body.taxes as Record<string, unknown>[] | undefined) ?? [];
	const number = (value: unknown) =>
		value === "" || value == null || Number.isNaN(Number(value)) ? null : String(value);
	const valid = taxes.filter((tax) => tax.chargeType && tax.accountHeadId);
	return computeTotals({
		items: items.map((row) => ({
			qty: number(row.qty) ?? 0,
			rate: number(row.rate),
			priceListRate: number(row.priceListRate),
			discountPercentage: number(row.discountPercentage),
			discountAmount: number(row.discountAmount),
		})),
		taxes: valid.map((tax): TotalsTax => ({
			chargeType: tax.chargeType as TotalsTax["chargeType"],
			accountHeadId: String(tax.accountHeadId),
			rate: number(tax.rate),
			taxAmount: number(tax.taxAmount),
			rowId: tax.rowId ? Number(tax.rowId) : null,
			includedInPrintRate: Boolean(tax.includedInPrintRate),
			category: (tax.category as TotalsTax["category"]) ?? "Total",
			addDeductTax: (tax.addDeductTax as TotalsTax["addDeductTax"]) ?? "Add",
		})),
		conversionRate: number(body.conversionRate),
		disableRoundedTotal: Boolean(body.disableRoundedTotal),
	});
}

// Badge colours for buying and selling statuses, as ERPNext's list indicators.
export function statusTheme(status: string | undefined): "gray" | "green" | "red" | "amber" | "blue" {
	switch (status) {
		case "Cancelled":
		case "Overdue":
		case "Rejected":
		case "Scrapped":
		case "Out of Order":
			return "red";
		case "Completed":
		case "Paid":
		case "Received":
		case "Ordered":
		case "Fully Depreciated":
		case "Sold":
		case "Return Issued":
			return "green";
		case "Pending Approval":
		case "To Receive and Bill":
		case "To Bill":
		case "To Receive":
		case "To Deliver and Bill":
		case "To Deliver":
		case "Partially Ordered":
		case "Unpaid":
		case "On Hold":
		case "In Maintenance":
		case "Pending":
			return "amber";
		case "Submitted":
		case "Open":
		case "Return":
		case "Debit Note Issued":
		case "Credit Note Issued":
		case "Partially Depreciated":
		case "Planned":
		case "Capitalized":
			return "blue";
		default:
			return "gray";
	}
}
