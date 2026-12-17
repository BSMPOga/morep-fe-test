import { z } from "zod";
import { paymentTermsFields } from "./payment-terms";
import { transactionTaxSchema } from "./buying";

// Bodies of the selling documents, as a draft is saved. Links are ids; computed fields (amounts, totals, statuses,
// the pricing rule applied) are worked out by the API and returned beside the body.

const id = z.uuid();
const link = id
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const date = z.iso.date();
const optionalDate = date
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const text = (max = 500) =>
	z
		.string()
		.trim()
		.max(max)
		.nullish()
		.transform((value) => value || null);
const optionalDecimal = (places = 4) =>
	z
		.string()
		.regex(new RegExp(`^\\d+(\\.\\d{1,${places}})?$`), `Enter a number with up to ${places} decimal places`)
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null);
// Negative on a return (credit note).
const qty = z.string().regex(/^-?\d+(\.\d{1,4})?$/, "Enter a quantity with up to 4 decimal places");
const currency = z.string().regex(/^[A-Z]{3}$/, "Enter a 3-letter ISO currency code");

export const SELLING_DOCTYPES = ["Quotation", "Sales Order", "Sales Invoice"] as const;
export type SellingDoctype = (typeof SELLING_DOCTYPES)[number];

export const sellingItem = {
	itemId: id,
	qty,
	uomId: link,
	priceListRate: optionalDecimal(),
	discountPercentage: optionalDecimal(2),
	discountAmount: optionalDecimal(),
	rate: optionalDecimal(),
	itemTaxTemplateId: link,
	warehouseId: link,
	costCenterId: link,
	description: text(),
};

export const sellingHeader = {
	customerId: id,
	currency: currency.nullish().transform((value) => value ?? null),
	conversionRate: optionalDecimal(9),
	sellingPriceListId: link,
	setWarehouseId: link,
	taxesAndChargesTemplateId: link,
	// Pricing rules apply unless this is set.
	ignorePricingRule: z.boolean().default(false),
	projectId: link,
	disableRoundedTotal: z.boolean().default(false),
	remarks: text(2000),
	taxes: z.array(transactionTaxSchema).default([]),
};

export const quotationSchema = z.object({
	...sellingHeader,
	...paymentTermsFields,
	transactionDate: date,
	validTill: optionalDate,
	items: z.array(z.object(sellingItem)).min(1, "Add at least one item"),
});

export const salesOrderSchema = z.object({
	...sellingHeader,
	...paymentTermsFields,
	transactionDate: date,
	deliveryDate: date,
	items: z
		.array(
			z.object({ ...sellingItem, deliveryDate: optionalDate, quotationItemId: link, blanketOrderId: link }),
		)
		.min(1, "Add at least one item"),
});

export const salesInvoiceSchema = z.object({
	...sellingHeader,
	...paymentTermsFields,
	// Timesheet logs this invoice bills (blank amounts: what is left unbilled on the log).
	timesheets: z
		.array(
			z.object({
				timesheetLogId: id,
				billingHours: optionalDecimal(),
				billingAmount: optionalDecimal(),
			}),
		)
		.default([]),
	postingDate: date,
	dueDate: optionalDate,
	updateStock: z.boolean().default(false),
	isReturn: z.boolean().default(false),
	returnAgainstId: link,
	items: z
		.array(
			z.object({
				...sellingItem,
				incomeAccountId: link,
				salesOrderItemId: link,
				// Billing a delivery note row (the invoice then cannot update stock).
				deliveryNoteItemId: link,
				// Billing a timesheet.
				timesheetId: link,
				returnAgainstItemId: link,
				// Selling a fixed asset: the asset is disposed of when the invoice is submitted.
				assetId: link,
			}),
		)
		.min(1, "Add at least one item"),
});

export const sellingSchemas = {
	Quotation: quotationSchema,
	"Sales Order": salesOrderSchema,
	"Sales Invoice": salesInvoiceSchema,
} as const satisfies Record<SellingDoctype, z.ZodType>;

// Which documents a new draft can be made from: target <- source.
export const SELLING_MAPPINGS = [
	{ target: "Sales Order", source: "Quotation" },
	{ target: "Sales Invoice", source: "Sales Order" },
	{ target: "Sales Invoice", source: "Sales Invoice" },
	{ target: "Sales Invoice", source: "Delivery Note" },
] as const;
