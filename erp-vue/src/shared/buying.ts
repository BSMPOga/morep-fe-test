import { z } from "zod";
import { paymentTermsFields } from "./payment-terms";
import { CHARGE_TYPES } from "./setup";

// Bodies of the buying documents, as a draft is saved. Links are ids. Computed fields (amounts, totals, statuses)
// are not part of a body: the API works them out with computeTotals and returns them beside it.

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
const decimal = (places = 4) =>
	z
		.string()
		.regex(new RegExp(`^\\d+(\\.\\d{1,${places}})?$`), `Enter a number with up to ${places} decimal places`);
const optionalDecimal = (places = 4) =>
	decimal(places)
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null);
// Negative on a return (debit note).
const qty = z.string().regex(/^-?\d+(\.\d{1,4})?$/, "Enter a quantity with up to 4 decimal places");
const currency = z.string().regex(/^[A-Z]{3}$/, "Enter a 3-letter ISO currency code");

export const BUYING_DOCTYPES = [
	"Request for Quotation",
	"Supplier Quotation",
	"Purchase Order",
	"Purchase Invoice",
] as const;
export type BuyingDoctype = (typeof BUYING_DOCTYPES)[number];

export const transactionTaxSchema = z.object({
	chargeType: z.enum(CHARGE_TYPES),
	accountHeadId: id,
	rate: optionalDecimal(),
	// The amount of an Actual charge; negative on a debit note.
	taxAmount: z
		.string()
		.regex(/^-?\d+(\.\d{1,2})?$/, "Enter an amount with up to 2 decimal places")
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	rowId: z
		.number()
		.int()
		.positive()
		.nullish()
		.transform((value) => value ?? null),
	includedInPrintRate: z.boolean().default(false),
	category: z.enum(["Total", "Valuation", "Valuation and Total"]).default("Total"),
	addDeductTax: z.enum(["Add", "Deduct"]).default("Add"),
	costCenterId: link,
	description: text(),
});

export const pricedItem = {
	itemId: id,
	qty,
	uomId: link,
	priceListRate: optionalDecimal(),
	discountPercentage: optionalDecimal(2),
	rate: optionalDecimal(),
	itemTaxTemplateId: link,
	warehouseId: link,
	costCenterId: link,
	description: text(),
};

export const pricedHeader = {
	supplierId: id,
	currency: currency.nullish().transform((value) => value ?? null),
	conversionRate: optionalDecimal(9),
	buyingPriceListId: link,
	setWarehouseId: link,
	taxesAndChargesTemplateId: link,
	disableRoundedTotal: z.boolean().default(false),
	remarks: text(2000),
	taxes: z.array(transactionTaxSchema).default([]),
};

export const requestForQuotationSchema = z.object({
	transactionDate: date,
	scheduleDate: optionalDate,
	messageForSupplier: text(5000),
	suppliers: z
		.array(
			z.object({
				supplierId: id,
				email: z
					.email()
					.nullish()
					.or(z.literal(""))
					.transform((value) => value || null),
				sendEmail: z.boolean().default(true),
			}),
		)
		.min(1, "Add at least one supplier"),
	items: z
		.array(
			z.object({
				itemId: id,
				qty,
				uomId: link,
				warehouseId: link,
				scheduleDate: optionalDate,
				description: text(),
			}),
		)
		.min(1, "Add at least one item"),
});

export const supplierQuotationSchema = z.object({
	...pricedHeader,
	transactionDate: date,
	validTill: optionalDate,
	quotationNumber: text(140),
	items: z
		.array(z.object({ ...pricedItem, requestForQuotationItemId: link }))
		.min(1, "Add at least one item"),
});

export const purchaseOrderSchema = z.object({
	...pricedHeader,
	...paymentTermsFields,
	transactionDate: date,
	scheduleDate: date,
	items: z
		.array(
			z.object({
				...pricedItem,
				scheduleDate: optionalDate,
				supplierQuotationItemId: link,
				// Ordering a row of a purchase material request.
				materialRequestItemId: link,
				blanketOrderId: link,
			}),
		)
		.min(1, "Add at least one item"),
});

export const purchaseInvoiceSchema = z.object({
	...pricedHeader,
	...paymentTermsFields,
	postingDate: date,
	dueDate: optionalDate,
	billNo: text(140),
	billDate: optionalDate,
	updateStock: z.boolean().default(false),
	isReturn: z.boolean().default(false),
	returnAgainstId: link,
	items: z
		.array(
			z.object({
				...pricedItem,
				expenseAccountId: link,
				purchaseOrderItemId: link,
				// Billing a purchase receipt row (the invoice then cannot update stock).
				purchaseReceiptItemId: link,
				projectId: link,
				returnAgainstItemId: link,
			}),
		)
		.min(1, "Add at least one item"),
});

export const buyingSchemas = {
	"Request for Quotation": requestForQuotationSchema,
	"Supplier Quotation": supplierQuotationSchema,
	"Purchase Order": purchaseOrderSchema,
	"Purchase Invoice": purchaseInvoiceSchema,
} as const satisfies Record<BuyingDoctype, z.ZodType>;

export type RequestForQuotationBody = z.infer<typeof requestForQuotationSchema>;
export type SupplierQuotationBody = z.infer<typeof supplierQuotationSchema>;
export type PurchaseOrderBody = z.infer<typeof purchaseOrderSchema>;
export type PurchaseInvoiceBody = z.infer<typeof purchaseInvoiceSchema>;
export type TransactionTax = z.infer<typeof transactionTaxSchema>;

// Which documents a new draft can be made from: target <- source.
export const BUYING_MAPPINGS = [
	{ target: "Supplier Quotation", source: "Request for Quotation" },
	{ target: "Purchase Order", source: "Supplier Quotation" },
	{ target: "Purchase Invoice", source: "Purchase Order" },
	{ target: "Purchase Invoice", source: "Purchase Invoice" },
	{ target: "Purchase Invoice", source: "Purchase Receipt" },
] as const;
