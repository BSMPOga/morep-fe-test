import { z } from "zod";
import { serialNosSchema } from "./stock";

// Quality inspection, landed costs, putaway rules, pick lists, packing slips and shipments. Bodies as a draft is
// saved; computed fields (statuses, totals, charges, locations) are worked out by the API.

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
const required = (max = 500) => z.string().trim().min(1, "Required").max(max);
const decimal = (places = 4) =>
	z
		.string()
		.regex(new RegExp(`^\\d+(\\.\\d{1,${places}})?$`), `Enter a number with up to ${places} decimal places`);
const optionalDecimal = (places = 4) =>
	decimal(places)
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null);
// Acceptance limits may be below zero (a temperature).
const signed = z
	.string()
	.regex(/^-?\d+(\.\d{1,6})?$/, "Enter a number")
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const optionalInt = (min: number) =>
	z.preprocess(
		(value) => (value === "" || value == null ? null : typeof value === "string" ? Number(value) : value),
		z.number().int().min(min).nullable(),
	);
const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, "Enter a time as HH:MM");

export const STOCK_OPERATIONS_DOCTYPES = [
	"Quality Inspection",
	"Landed Cost Voucher",
	"Pick List",
	"Packing Slip",
	"Shipment",
] as const;
export type StockOperationsDoctype = (typeof STOCK_OPERATIONS_DOCTYPES)[number];

// Quality inspection

export const QI_REFERENCE_TYPES = [
	"Purchase Receipt",
	"Purchase Invoice",
	"Delivery Note",
	"Sales Invoice",
	"Stock Entry",
] as const;
export const QI_STATUSES = ["Accepted", "Rejected"] as const;

// Incoming for purchases, Outgoing for deliveries, In Process for stock entries.
export const inspectionType = (referenceType: string) =>
	referenceType.startsWith("Purchase")
		? "Incoming"
		: referenceType === "Stock Entry"
			? "In Process"
			: "Outgoing";

export const qualityInspectionSchema = z.object({
	referenceType: z.enum(QI_REFERENCE_TYPES),
	referenceId: id,
	itemId: id,
	batchId: link,
	reportDate: date,
	sampleSize: optionalDecimal(),
	inspectedBy: text(140),
	// Blank: the item's template.
	templateId: link,
	manualInspection: z.boolean().default(false),
	// Typed only for a manual inspection; otherwise worked out from the readings.
	status: z.enum(QI_STATUSES).default("Accepted"),
	remarks: text(2000),
	readings: z
		.array(
			z.object({
				parameterId: id,
				numeric: z.boolean().default(true),
				minValue: signed,
				maxValue: signed,
				// The expected text of a non-numeric reading.
				value: text(),
				// Numbers one per line (numeric), or the observed text.
				reading: text(2000),
				manualInspection: z.boolean().default(false),
				status: z
					.enum(QI_STATUSES)
					.nullish()
					.or(z.literal(""))
					.transform((value) => value || null),
			}),
		)
		.default([]),
});

// A reading's values: the numbers it lists, one per line (commas also split).
export const readingValues = (reading: string | null | undefined) =>
	(reading ?? "")
		.split(/[\n,]/)
		.map((value) => value.trim())
		.filter(Boolean);

// A reading's status from its acceptance criteria: every number within min and max (and at least one), or the text
// equal to the expected value.
export function readingStatus(reading: {
	numeric: boolean;
	minValue?: string | null;
	maxValue?: string | null;
	value?: string | null;
	reading?: string | null;
}): "Accepted" | "Rejected" {
	if (!reading.numeric) return (reading.reading ?? "") === (reading.value ?? "") ? "Accepted" : "Rejected";
	const values = readingValues(reading.reading);
	if (!values.length) return "Rejected";
	const min = Number(reading.minValue ?? 0);
	const max = Number(reading.maxValue ?? 0);
	return values.every((value) => {
		const number = Number(value);
		return Number.isFinite(number) && number >= min && number <= max;
	})
		? "Accepted"
		: "Rejected";
}

// Landed cost voucher

export const LANDED_COST_RECEIPT_TYPES = ["Purchase Receipt", "Purchase Invoice"] as const;
export const DISTRIBUTE_CHARGES_BASED_ON = ["Qty", "Amount", "Distribute Manually"] as const;

export const landedCostVoucherSchema = z.object({
	postingDate: date,
	distributeChargesBasedOn: z.enum(DISTRIBUTE_CHARGES_BASED_ON).default("Qty"),
	receipts: z
		.array(z.object({ receiptDocumentType: z.enum(LANDED_COST_RECEIPT_TYPES), receiptDocumentId: id }))
		.min(1, "Add at least one receipt"),
	// Filled from the receipts on save; typed charges are kept for a manual distribution.
	items: z
		.array(z.object({ receiptItemId: id, applicableCharges: optionalDecimal(2), costCenterId: link }))
		.default([]),
	taxes: z
		// At least one by submit.
		.array(z.object({ expenseAccountId: id, description: text(), amount: decimal(2) }))
		.default([]),
});

// Pick list

export const PICK_LIST_PURPOSES = ["Delivery", "Material Transfer"] as const;

export const pickListSchema = z.object({
	purpose: z.enum(PICK_LIST_PURPOSES).default("Delivery"),
	customerId: link,
	// Pick only from the warehouses under this one.
	parentWarehouseId: link,
	pickManually: z.boolean().default(false),
	items: z
		.array(
			z.object({
				itemId: id,
				qty: decimal(),
				uomId: link,
				warehouseId: link,
				batchId: link,
				serialNos: serialNosSchema,
				salesOrderItemId: link,
				// Blank: all of the row, on submit.
				pickedQty: optionalDecimal(),
			}),
		)
		.min(1, "Add at least one item"),
});

// Packing slip

export const packingSlipSchema = z.object({
	deliveryNoteId: id,
	// Blank: one after the highest package number used.
	fromCaseNo: optionalInt(1),
	toCaseNo: optionalInt(1),
	grossWeightPkg: optionalDecimal(),
	// Blank: everything left to pack on the delivery note.
	items: z
		.array(
			z.object({
				itemId: id,
				qty: decimal(),
				// Per unit; blank takes the item's weight per unit.
				netWeight: optionalDecimal(),
				weightUomId: link,
				description: text(),
			}),
		)
		.default([]),
});

// Shipment

export const SHIPMENT_PARTY_TYPES = ["Company", "Customer", "Supplier"] as const;
export const TRACKING_STATUSES = ["In Progress", "Delivered", "Returned", "Lost"] as const;

// Addresses and contact names are required by submit (a shipment made from a delivery note starts without them).
const end = (side: "pickup" | "delivery") => ({
	[`${side}Address`]: text(1000),
	[`${side}ContactName`]: text(140),
	[`${side}ContactPhone`]: text(40),
	[`${side}ContactEmail`]: z
		.email()
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
});

export const shipmentSchema = z.object({
	pickupFromType: z.enum(SHIPMENT_PARTY_TYPES).default("Company"),
	pickupPartyId: link,
	...end("pickup"),
	deliveryToType: z.enum(SHIPMENT_PARTY_TYPES).default("Customer"),
	deliveryPartyId: link,
	...end("delivery"),
	pickupDate: date,
	pickupFrom: time.default("09:00"),
	pickupTo: time.default("17:00"),
	shipmentType: z.enum(["Goods", "Documents"]).default("Goods"),
	pickupType: z.enum(["Pickup", "Self delivery"]).default("Pickup"),
	descriptionOfContent: text(1000),
	// Blank: the delivery notes' total.
	valueOfGoods: optionalDecimal(2),
	deliveryNotes: z.array(z.object({ deliveryNoteId: id })).default([]),
	parcels: z
		.array(
			z.object({
				length: decimal(2),
				width: decimal(2),
				height: decimal(2),
				weight: decimal(3),
				count: optionalInt(1).transform((value) => value ?? 1),
			}),
		)
		// At least one by submit.
		.default([]),
});

// Recorded on a submitted shipment.
export const shipmentBookingSchema = z.object({
	serviceProvider: text(140),
	carrier: text(140),
	carrierService: text(140),
	awbNumber: required(140),
	shipmentAmount: optionalDecimal(2),
	trackingUrl: z
		.url()
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
});

export const shipmentTrackingSchema = z.object({
	trackingStatus: z.enum(TRACKING_STATUSES),
	trackingStatusInfo: text(1000),
});

export const stockOperationsSchemas = {
	"Quality Inspection": qualityInspectionSchema,
	"Landed Cost Voucher": landedCostVoucherSchema,
	"Pick List": pickListSchema,
	"Packing Slip": packingSlipSchema,
	Shipment: shipmentSchema,
} as const satisfies Record<StockOperationsDoctype, z.ZodType>;

// New drafts made from a submitted document: target <- source.
export const STOCK_OPERATIONS_MAPPINGS = [
	{ target: "Landed Cost Voucher", source: "Purchase Receipt" },
	{ target: "Landed Cost Voucher", source: "Purchase Invoice" },
	{ target: "Pick List", source: "Sales Order" },
	{ target: "Delivery Note", source: "Pick List" },
	{ target: "Stock Entry", source: "Pick List" },
	{ target: "Shipment", source: "Delivery Note" },
] as const;
