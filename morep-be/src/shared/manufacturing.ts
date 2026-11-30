import { z } from "zod";

// Bodies of the manufacturing documents and material requests, as a draft is saved. Links are ids; computed fields
// (costs, scaled items, quantities done, statuses) are worked out by the API and returned beside the body.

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
const decimal = (places = 4) =>
	z
		.string()
		.regex(new RegExp(`^\\d+(\\.\\d{1,${places}})?$`), `Enter a number with up to ${places} decimal places`);
const optionalDecimal = (places = 4) =>
	decimal(places)
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null);
// Date and time, as a form's "2026-01-01T09:30" or a full ISO timestamp.
const dateTime = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/, "Enter a date and time");

export const MANUFACTURING_DOCTYPES = ["BOM", "Work Order", "Job Card", "Production Plan"] as const;
export type ManufacturingDoctype = (typeof MANUFACTURING_DOCTYPES)[number];

export const RM_COST_AS_PER = ["Valuation Rate", "Price List", "Manual"] as const;

export const bomSchema = z.object({
	itemId: id,
	quantity: decimal(),
	isActive: z.boolean().default(true),
	isDefault: z.boolean().default(true),
	withOperations: z.boolean().default(false),
	routingId: link,
	rmCostAsPer: z.enum(RM_COST_AS_PER).default("Valuation Rate"),
	buyingPriceListId: link,
	// Units lost in making the item, as a percentage of what is made.
	processLossPercentage: optionalDecimal(),
	// A phantom BOM is never made on its own: work orders explode through it.
	isPhantomBom: z.boolean().default(false),
	items: z.array(
		z.object({
			itemId: id,
			qty: decimal(),
			uomId: link,
			// Typed when the BOM's raw material cost is Manual.
			rate: optionalDecimal(),
			// A sub-assembly's own BOM.
			bomId: link,
			sourceWarehouseId: link,
			// Work orders may use an Item Alternative of this item.
			allowAlternativeItem: z.boolean().default(false),
		}),
	),
	// A blank time takes the operation's sub-operations' time.
	operations: z
		.array(z.object({ operationId: id, workstationId: link, timeInMins: optionalDecimal(2) }))
		.default([]),
	scrapItems: z.array(z.object({ itemId: id, stockQty: decimal(), rate: optionalDecimal() })).default([]),
});

export const workOrderSchema = z.object({
	productionItemId: id,
	bomId: id,
	qty: decimal(),
	useMultiLevelBom: z.boolean().default(true),
	sourceWarehouseId: link,
	wipWarehouseId: link,
	fgWarehouseId: link,
	scrapWarehouseId: link,
	plannedStartDate: date,
	salesOrderItemId: link,
	productionPlanItemId: link,
	materialRequestItemId: link,
	projectId: link,
	// Source warehouses chosen per item (by item id); the items themselves come from the BOM.
	items: z.array(z.object({ itemId: id, sourceWarehouseId: link })).default([]),
});

export const jobCardSchema = z.object({
	timeLogs: z
		.array(z.object({ fromTime: dateTime, toTime: dateTime, completedQty: optionalDecimal() }))
		.default([]),
});

export const productionPlanSchema = z.object({
	postingDate: date,
	// Where raw materials are counted and requested.
	forWarehouseId: link,
	items: z
		.array(
			z.object({
				itemId: id,
				bomId: link,
				plannedQty: decimal(),
				warehouseId: link,
				plannedStartDate: optionalDate,
				salesOrderItemId: link,
			}),
		)
		.min(1, "Add at least one item"),
});

export const MATERIAL_REQUEST_TYPES = [
	"Purchase",
	"Material Transfer",
	"Material Issue",
	"Manufacture",
] as const;

export const materialRequestSchema = z.object({
	materialRequestType: z.enum(MATERIAL_REQUEST_TYPES).default("Purchase"),
	transactionDate: date,
	scheduleDate: optionalDate,
	setWarehouseId: link,
	items: z
		.array(
			z.object({
				itemId: id,
				qty: decimal(),
				uomId: link,
				warehouseId: link,
				scheduleDate: optionalDate,
			}),
		)
		.min(1, "Add at least one item"),
});

export const subcontractingOrderSchema = z.object({
	supplierId: id,
	transactionDate: date,
	// Where the supplier keeps the materials sent to them.
	supplierWarehouseId: id,
	items: z
		.array(
			z.object({
				itemId: id,
				bomId: link,
				qty: decimal(),
				// The service cost per unit.
				rate: decimal(),
				warehouseId: id,
			}),
		)
		.min(1, "Add at least one item"),
	// Where each supplied material comes from (by item id); the materials themselves come from the BOMs.
	suppliedItems: z.array(z.object({ itemId: id, sourceWarehouseId: link })).default([]),
});

export const subcontractingReceiptSchema = z.object({
	subcontractingOrderId: id,
	postingDate: date,
	items: z
		.array(z.object({ orderItemId: id, qty: decimal(), warehouseId: link }))
		.min(1, "Add at least one item"),
});

export const BLANKET_ORDER_TYPES = ["Selling", "Purchasing"] as const;

export const blanketOrderSchema = z.object({
	blanketOrderType: z.enum(BLANKET_ORDER_TYPES),
	customerId: link,
	supplierId: link,
	fromDate: date,
	toDate: date,
	items: z.array(z.object({ itemId: id, qty: decimal(), rate: decimal() })).min(1, "Add at least one item"),
});

export const salesForecastSchema = z.object({
	fromDate: date,
	toDate: date,
	warehouseId: link,
	items: z
		.array(z.object({ itemId: id, deliveryDate: date, forecastQty: decimal() }))
		.min(1, "Add at least one item"),
});

// Planned per item and date from sales orders and forecasts; computed on save.
export const masterProductionScheduleSchema = z.object({ fromDate: date, toDate: date, warehouseId: link });

export const manufacturingSchemas = {
	BOM: bomSchema,
	"Work Order": workOrderSchema,
	"Job Card": jobCardSchema,
	"Production Plan": productionPlanSchema,
	"Material Request": materialRequestSchema,
	"Subcontracting Order": subcontractingOrderSchema,
	"Subcontracting Receipt": subcontractingReceiptSchema,
	"Blanket Order": blanketOrderSchema,
	"Sales Forecast": salesForecastSchema,
	"Master Production Schedule": masterProductionScheduleSchema,
} as const;

export const MANUFACTURING_EXTENDED_DOCTYPES = [
	"Subcontracting Order",
	"Subcontracting Receipt",
	"Blanket Order",
	"Sales Forecast",
	"Master Production Schedule",
] as const;
export type ManufacturingExtendedDoctype = (typeof MANUFACTURING_EXTENDED_DOCTYPES)[number];

// New drafts made from a submitted document: target <- source.
export const MANUFACTURING_MAPPINGS = [
	{ target: "Stock Entry", source: "Work Order" },
	{ target: "Purchase Order", source: "Material Request" },
	{ target: "Production Plan", source: "Sales Order" },
	{ target: "Stock Entry", source: "Material Request" },
	{ target: "Work Order", source: "Material Request" },
	{ target: "Stock Entry", source: "Subcontracting Order" },
	{ target: "Subcontracting Receipt", source: "Subcontracting Order" },
	{ target: "Sales Order", source: "Blanket Order" },
	{ target: "Purchase Order", source: "Blanket Order" },
	{ target: "Production Plan", source: "Master Production Schedule" },
] as const;
