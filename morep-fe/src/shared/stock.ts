import { z } from "zod";
import { pricedHeader, pricedItem } from "./buying";
import { sellingHeader, sellingItem } from "./selling";

// Bodies of the stock documents, as a draft is saved. Links are ids; computed fields (amounts, totals, values,
// statuses) are worked out by the API and returned beside the body.

const id = z.uuid();
const link = id
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const date = z.iso.date();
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

// Serial numbers: a list, or a form's text with one per line (commas also split).
export const serialNosSchema = z.preprocess(
	(value) =>
		typeof value === "string"
			? value
					.split(/[\n,]/)
					.map((serial) => serial.trim())
					.filter(Boolean)
			: (value ?? []),
	z.array(z.string().trim().min(1).max(140)),
);
// Their text in a form: one per line.
export const serialNosText = (serials: unknown) => (Array.isArray(serials) ? serials.join("\n") : "");

export const STOCK_DOCTYPES = [
	"Purchase Receipt",
	"Delivery Note",
	"Stock Entry",
	"Stock Reconciliation",
] as const;
export type StockDoctype = (typeof STOCK_DOCTYPES)[number];

const tracked = { batchId: link, serialNos: serialNosSchema };

export const purchaseReceiptSchema = z.object({
	...pricedHeader,
	postingDate: date,
	isReturn: z.boolean().default(false),
	returnAgainstId: link,
	// Splits the rows over the item's putaway rules on save.
	applyPutawayRule: z.boolean().default(false),
	items: z
		.array(
			z.object({
				...pricedItem,
				...tracked,
				purchaseOrderItemId: link,
				returnAgainstItemId: link,
			}),
		)
		.min(1, "Add at least one item"),
});

export const deliveryNoteSchema = z.object({
	...sellingHeader,
	postingDate: date,
	isReturn: z.boolean().default(false),
	returnAgainstId: link,
	items: z
		.array(
			z.object({
				...sellingItem,
				...tracked,
				// Cost of goods sold; blank takes the company's default expense account.
				expenseAccountId: link,
				salesOrderItemId: link,
				returnAgainstItemId: link,
				pickListItemId: link,
			}),
		)
		.min(1, "Add at least one item"),
});

export const STOCK_ENTRY_PURPOSES = [
	"Material Receipt",
	"Material Issue",
	"Material Transfer",
	"Repack",
	"Material Transfer for Manufacture",
	"Manufacture",
	"Material Consumption for Manufacture",
	"Send to Subcontractor",
] as const;
export type StockEntryPurpose = (typeof STOCK_ENTRY_PURPOSES)[number];

export const stockEntrySchema = z.object({
	purpose: z.enum(STOCK_ENTRY_PURPOSES),
	postingDate: date,
	// Defaults for the rows' source and target warehouses.
	fromWarehouseId: link,
	toWarehouseId: link,
	remarks: text(2000),
	// A work order's transfer or manufacture: the order and how many finished items it is for.
	workOrderId: link,
	fgCompletedQty: optionalDecimal(),
	// A Send to Subcontractor's order.
	subcontractingOrderId: link,
	projectId: link,
	// Material receipts and transfers: split the rows over the items' putaway rules on save.
	applyPutawayRule: z.boolean().default(false),
	// The rows that move stock need an accepted quality inspection.
	inspectionRequired: z.boolean().default(false),
	items: z
		.array(
			z.object({
				itemId: id,
				sWarehouseId: link,
				tWarehouseId: link,
				qty: decimal(),
				uomId: link,
				// Incoming rows of a material receipt; others are valued by the stock ledger.
				basicRate: optionalDecimal(),
				allowZeroValuationRate: z.boolean().default(false),
				// The difference account; blank takes the company's stock adjustment account.
				expenseAccountId: link,
				costCenterId: link,
				...tracked,
				// A manufacture's finished item and its scrap.
				isFinishedItem: z.boolean().default(false),
				isScrapItem: z.boolean().default(false),
				pickListItemId: link,
				// An alternative item's BOM item (the work order item it stands in for).
				originalItemId: link,
				// The material request row this entry fulfils.
				materialRequestItemId: link,
			}),
		)
		.min(1, "Add at least one item"),
	additionalCosts: z
		.array(z.object({ expenseAccountId: id, description: text(), amount: decimal(2) }))
		.default([]),
});

export const STOCK_RECONCILIATION_PURPOSES = ["Stock Reconciliation", "Opening Stock"] as const;

export const stockReconciliationSchema = z.object({
	purpose: z.enum(STOCK_RECONCILIATION_PURPOSES).default("Stock Reconciliation"),
	postingDate: date,
	// Blank: Temporary Opening for opening stock, else the company's stock adjustment account.
	expenseAccountId: link,
	costCenterId: link,
	items: z
		.array(
			z.object({
				itemId: id,
				warehouseId: id,
				qty: decimal(),
				valuationRate: decimal(),
				...tracked,
			}),
		)
		.min(1, "Add at least one item"),
});

export const stockSchemas = {
	"Purchase Receipt": purchaseReceiptSchema,
	"Delivery Note": deliveryNoteSchema,
	"Stock Entry": stockEntrySchema,
	"Stock Reconciliation": stockReconciliationSchema,
} as const satisfies Record<StockDoctype, z.ZodType>;

// Stock rows of a repair or a capitalization: what leaves which warehouse.
export const consumedStockRowSchema = z.object({
	itemId: id,
	warehouseId: id,
	qty: decimal(),
	...tracked,
});

// New drafts made from a submitted document: target <- source.
export const STOCK_MAPPINGS = [
	{ target: "Purchase Receipt", source: "Purchase Order" },
	{ target: "Purchase Receipt", source: "Purchase Receipt" },
	{ target: "Delivery Note", source: "Sales Order" },
	{ target: "Delivery Note", source: "Delivery Note" },
] as const;
