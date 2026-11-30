import { z } from "zod";
import { consumedStockRowSchema } from "./stock";

// Bodies of the asset documents, as a draft is saved. Links are ids; computed fields (the depreciation schedule, value
// after depreciation, status, repair cost) are worked out by the API and returned beside the body.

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
const amount = z.string().regex(/^\d+(\.\d{1,2})?$/, "Enter an amount with up to 2 decimal places");
const optionalAmount = amount
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
// A whole number, or a form's text of one; blank is null.
const count = z.preprocess(
	(value) => (value === "" || value == null ? null : typeof value === "string" ? Number(value) : value),
	z.number().int().min(0).nullable(),
);

export const ASSET_DOCTYPES = [
	"Asset",
	"Asset Movement",
	"Asset Repair",
	"Asset Maintenance Log",
	"Asset Value Adjustment",
	"Asset Capitalization",
] as const;
export type AssetDoctype = (typeof ASSET_DOCTYPES)[number];

export const DEPRECIATION_METHODS = [
	"Straight Line",
	"Written Down Value",
	"Double Declining Balance",
] as const;
export type DepreciationMethod = (typeof DEPRECIATION_METHODS)[number];

export const assetSchema = z.object({
	itemId: id,
	// Blank takes the item's name.
	assetName: text(140),
	// Blank takes the item's asset category.
	assetCategoryId: link,
	locationId: id,
	costCenterId: link,
	purchaseDate: date,
	availableForUseDate: date,
	// An asset the company already owned before using this system: no purchase invoice, opening depreciation allowed.
	isExistingAsset: z.boolean().default(false),
	purchaseInvoiceId: link,
	purchaseInvoiceItemId: link,
	purchaseReceiptId: link,
	purchaseReceiptItemId: link,
	// A composite asset is built by asset capitalizations, which set its cost.
	isCompositeAsset: z.boolean().default(false),
	netPurchaseAmount: optionalAmount,
	openingAccumulatedDepreciation: optionalAmount,
	openingNumberOfBookedDepreciations: count,
	calculateDepreciation: z.boolean().default(false),
	// Blank takes the asset category's settings.
	depreciationMethod: z
		.enum(DEPRECIATION_METHODS)
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	totalNumberOfDepreciations: count,
	frequencyOfDepreciation: count,
	// Blank: the last day of the available-for-use month.
	depreciationStartDate: optionalDate,
	expectedValueAfterUsefulLife: optionalAmount,
	// Written Down Value: blank works it out from the expected value after useful life.
	rateOfDepreciation: optionalAmount,
	maintenanceRequired: z.boolean().default(false),
});

export const ASSET_MOVEMENT_PURPOSES = ["Issue", "Receipt", "Transfer", "Transfer and Issue"] as const;

export const assetMovementSchema = z.object({
	purpose: z.enum(ASSET_MOVEMENT_PURPOSES),
	transactionDate: date,
	assets: z
		.array(
			z.object({
				assetId: id,
				sourceLocationId: link,
				targetLocationId: link,
				fromEmployeeId: link,
				toEmployeeId: link,
			}),
		)
		.min(1, "Add at least one asset"),
});

export const assetRepairSchema = z.object({
	assetId: id,
	failureDate: date,
	repairStatus: z.enum(["Pending", "Completed"]).default("Pending"),
	completionDate: optionalDate,
	description: text(2000),
	actionsPerformed: text(2000),
	costCenterId: link,
	// Adds the repair cost to the asset's value, which then depreciates over its remaining life.
	capitalizeRepairCost: z.boolean().default(false),
	// Months added to the asset's life (capitalized repairs only).
	increaseInAssetLife: count,
	invoices: z
		.array(z.object({ purchaseInvoiceId: id, expenseAccountId: id, repairCost: amount }))
		.default([]),
	// Spare parts taken from stock when the repair is submitted.
	stockItems: z.array(consumedStockRowSchema).default([]),
});

export const MAINTENANCE_LOG_STATUSES = ["Planned", "Overdue", "Completed", "Cancelled"] as const;

export const assetMaintenanceLogSchema = z.object({
	assetMaintenanceId: id,
	taskId: id,
	maintenanceStatus: z.enum(MAINTENANCE_LOG_STATUSES).default("Planned"),
	completionDate: optionalDate,
	actionsPerformed: text(2000),
});

// A revaluation or impairment. The current value and the difference are worked out by the API.
export const assetValueAdjustmentSchema = z.object({
	assetId: id,
	date,
	newAssetValue: amount,
	differenceAccountId: id,
	// Blank takes the asset's cost center, else the company's depreciation cost center.
	costCenterId: link,
});

// Stock, other assets and services capitalized into a draft composite asset.
export const assetCapitalizationSchema = z.object({
	targetAssetId: id,
	postingDate: date,
	costCenterId: link,
	stockItems: z.array(consumedStockRowSchema).default([]),
	assetItems: z.array(z.object({ assetId: id })).default([]),
	serviceItems: z
		.array(
			z.object({
				itemId: id,
				expenseAccountId: id,
				qty: z.string().regex(/^\d+(\.\d{1,4})?$/, "Enter a quantity with up to 4 decimal places"),
				rate: amount,
			}),
		)
		.default([]),
});

export const assetSchemas = {
	Asset: assetSchema,
	"Asset Movement": assetMovementSchema,
	"Asset Repair": assetRepairSchema,
	"Asset Maintenance Log": assetMaintenanceLogSchema,
	"Asset Value Adjustment": assetValueAdjustmentSchema,
	"Asset Capitalization": assetCapitalizationSchema,
} as const satisfies Record<AssetDoctype, z.ZodType>;

// New drafts made from a submitted document: target <- source.
export const ASSET_MAPPINGS = [
	{ target: "Asset", source: "Purchase Invoice" },
	{ target: "Asset", source: "Purchase Receipt" },
] as const;
