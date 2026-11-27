import type { SellingDoctype } from "../../shared";
import type { Field } from "../masters/definitions";
import {
	amountColumn,
	currency,
	enabled,
	exchangeRate,
	itemColumn,
	leaf,
	qtyColumn,
	rateColumn,
	remarks,
	rounding,
	setWarehouse,
	TAX_COLUMNS,
	today,
	uomColumn,
	warehouseColumn,
	type BuyingForm,
	withPaymentTerms,
} from "../buying/buying";

// How the selling forms lay out their fields. Pricing rules apply on save; the row then shows the rule's discount or
// rate.

export const customerField: Field = {
	key: "customerId",
	label: "Customer",
	type: "link",
	link: "Customer",
	pick: enabled,
	required: true,
};
const priceList: Field = {
	key: "sellingPriceListId",
	label: "Price List",
	type: "link",
	link: "Price List",
	pick: (option) => enabled(option) && Boolean(option.selling),
	section: "Currency and Price List",
};
const ignorePricingRule: Field = {
	key: "ignorePricingRule",
	label: "Ignore Pricing Rule",
	type: "check",
	section: "Currency and Price List",
};
const taxTemplate: Field = {
	key: "taxesAndChargesTemplateId",
	label: "Sales Taxes and Charges Template",
	type: "link",
	link: "Sales Taxes and Charges Template",
	pick: enabled,
	section: "Taxes and Charges",
};

// Selling taxes always count towards the total and add, so they have no category or add/deduct.
export const SALES_TAX_COLUMNS: Field[] = TAX_COLUMNS.filter(
	(column) => column.key !== "category" && column.key !== "addDeductTax",
);

const discountColumn: Field = { key: "discountPercentage", label: "Discount (%)", type: "decimal" };

export const sellingForm = (
	extraItems: Field[],
	header: Field[],
	dates: () => Record<string, unknown>,
): BuyingForm => ({
	header: [
		...header,
		currency,
		exchangeRate,
		priceList,
		ignorePricingRule,
		setWarehouse,
		taxTemplate,
		rounding,
		remarks,
	],
	tables: [
		{
			key: "items",
			label: "Items",
			columns: [
				itemColumn,
				qtyColumn,
				uomColumn,
				discountColumn,
				rateColumn,
				warehouseColumn,
				...extraItems,
				amountColumn,
			],
		},
		{ key: "taxes", label: "Sales Taxes and Charges", columns: SALES_TAX_COLUMNS },
	],
	priced: true,
	priceListField: "sellingPriceListId",
	defaults: () => ({
		...dates(),
		items: [],
		taxes: [],
		disableRoundedTotal: false,
		ignorePricingRule: false,
	}),
});

export const SELLING_FORMS: Record<SellingDoctype, BuyingForm> = {
	Quotation: withPaymentTerms(
		sellingForm(
			[],
			[
				customerField,
				{ key: "transactionDate", label: "Date", type: "date", required: true },
				{ key: "validTill", label: "Valid Till", type: "date" },
			],
			() => ({ transactionDate: today() }),
		),
	),
	"Sales Order": withPaymentTerms(
		sellingForm(
			[{ key: "deliveryDate", label: "Delivery Date", type: "date" }],
			[
				customerField,
				{ key: "transactionDate", label: "Date", type: "date", required: true },
				{ key: "deliveryDate", label: "Delivery Date", type: "date", required: true },
				{ key: "projectId", label: "Project", type: "link", link: "Project" },
			],
			() => ({ transactionDate: today(), deliveryDate: today() }),
		),
	),
	"Sales Invoice": withTimesheets(
		withPaymentTerms(
			sellingForm(
				[{ key: "incomeAccountId", label: "Income Account", type: "link", link: "Account", pick: leaf }],
				[
					customerField,
					{ key: "postingDate", label: "Posting Date", type: "date", required: true },
					{ key: "dueDate", label: "Due Date", type: "date" },
					{ key: "updateStock", label: "Update Stock", type: "check" },
					{ key: "isReturn", label: "Is Return (Credit Note)", type: "check", readOnly: true },
					{ key: "projectId", label: "Project", type: "link", link: "Project" },
				],
				() => ({ postingDate: today(), updateStock: false }),
			),
			true,
		),
	),
};

// An invoice's timesheet rows: the logs it bills ("Get Timesheets" fills them from the customer's billable logs).
function withTimesheets(form: BuyingForm): BuyingForm {
	return {
		...form,
		tables: [
			...form.tables,
			{
				key: "timesheets",
				label: "Timesheets",
				columns: [
					{ key: "timesheetLogId", label: "Timesheet Row", type: "data", readOnly: true },
					{ key: "projectId", label: "Project", type: "link", link: "Project", readOnly: true },
					{ key: "billingHours", label: "Billing Hours", type: "decimal" },
					{ key: "billingAmount", label: "Billing Amount", type: "decimal" },
				],
			},
		],
	};
}
