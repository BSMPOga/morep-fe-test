import { ASSET_MOVEMENT_PURPOSES, DEPRECIATION_METHODS, type AssetDoctype } from "../../shared";
import type { MasterOption } from "../masters/masters.api";
import type { Field } from "../masters/definitions";
import { enabled, leaf, today, type BuyingForm } from "../buying/buying";
import { batchColumn, serialColumn } from "../stock/stock";

// How the asset forms lay out their fields. The API holds every rule; the depreciation schedule it works out on save
// is shown read-only.

const location = (key: string, label: string, extra: Partial<Field> = {}): Field => ({
	key,
	label,
	type: "link",
	link: "Location",
	pick: leaf,
	...extra,
});
const employee = (key: string, label: string): Field => ({
	key,
	label,
	type: "link",
	link: "Employee",
	pick: (option: MasterOption) => enabled(option),
});
const asset: Field = {
	key: "assetId",
	label: "Asset",
	type: "link",
	link: "Asset",
	pick: enabled,
	required: true,
};
const costCenter: Field = {
	key: "costCenterId",
	label: "Cost Center",
	type: "link",
	link: "Cost Center",
	pick: leaf,
};

// Stock taken by a repair or a capitalization: valued by the stock ledger on submit.
const consumedStockColumns: Field[] = [
	{
		key: "itemId",
		label: "Item",
		type: "link",
		link: "Item",
		pick: (option) => enabled(option) && option.isStockItem !== false,
		required: true,
	},
	{ key: "warehouseId", label: "Warehouse", type: "link", link: "Warehouse", pick: leaf, required: true },
	{ key: "qty", label: "Quantity", type: "decimal", required: true, default: "1" },
	batchColumn,
	serialColumn,
	{ key: "amount", label: "Amount", type: "decimal", readOnly: true },
];

export const ASSET_FORMS: Record<AssetDoctype, BuyingForm> = {
	Asset: {
		header: [
			{
				key: "itemId",
				label: "Item",
				type: "link",
				link: "Item",
				pick: (option) => enabled(option) && Boolean(option.isFixedAsset),
				required: true,
			},
			{ key: "assetName", label: "Asset Name", type: "data" },
			{ key: "assetCategoryId", label: "Asset Category", type: "link", link: "Asset Category" },
			location("locationId", "Location", { required: true }),
			{ key: "custodianId", label: "Custodian", type: "link", link: "Employee", readOnly: true },
			{ ...costCenter, label: "Cost Center" },
			{ key: "isExistingAsset", label: "Is Existing Asset", type: "check", section: "Purchase Details" },
			{
				key: "isCompositeAsset",
				label: "Is Composite Asset",
				type: "check",
				section: "Purchase Details",
			},
			{
				key: "purchaseReceiptId",
				label: "Purchase Receipt",
				type: "link",
				link: "Purchase Receipt",
				pick: enabled,
				readOnly: true,
				section: "Purchase Details",
			},
			{
				key: "purchaseDate",
				label: "Purchase Date",
				type: "date",
				required: true,
				section: "Purchase Details",
			},
			{
				key: "availableForUseDate",
				label: "Available-for-use Date",
				type: "date",
				required: true,
				section: "Purchase Details",
			},
			{
				key: "netPurchaseAmount",
				label: "Net Purchase Amount",
				type: "decimal",
				required: true,
				section: "Purchase Details",
			},
			{
				key: "openingAccumulatedDepreciation",
				label: "Opening Accumulated Depreciation",
				type: "decimal",
				section: "Purchase Details",
			},
			{
				key: "openingNumberOfBookedDepreciations",
				label: "Opening Number of Booked Depreciations",
				type: "int",
				section: "Purchase Details",
			},
			{
				key: "maintenanceRequired",
				label: "Maintenance Required",
				type: "check",
				section: "Purchase Details",
			},
			{
				key: "calculateDepreciation",
				label: "Calculate Depreciation",
				type: "check",
				section: "Depreciation",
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
			{
				key: "depreciationStartDate",
				label: "Depreciation Start Date",
				type: "date",
				section: "Depreciation",
			},
			{
				key: "expectedValueAfterUsefulLife",
				label: "Expected Value After Useful Life",
				type: "decimal",
				section: "Depreciation",
			},
			{
				key: "rateOfDepreciation",
				label: "Rate of Depreciation (%)",
				type: "decimal",
				section: "Depreciation",
			},
			{
				key: "valueAfterDepreciation",
				label: "Value After Depreciation",
				type: "decimal",
				readOnly: true,
				section: "Depreciation",
			},
		],
		tables: [
			{
				key: "schedules",
				label: "Depreciation Schedule",
				readOnly: true,
				columns: [
					{ key: "scheduleDate", label: "Schedule Date", type: "date" },
					{ key: "depreciationAmount", label: "Depreciation Amount", type: "decimal" },
					{ key: "accumulatedDepreciationAmount", label: "Accumulated Depreciation", type: "decimal" },
					{ key: "voucherNo", label: "Posted Voucher", type: "data" },
				],
			},
		],
		priced: false,
		defaults: () => ({
			purchaseDate: today(),
			availableForUseDate: today(),
			calculateDepreciation: true,
			isExistingAsset: false,
			maintenanceRequired: false,
			schedules: [],
		}),
	},
	"Asset Movement": {
		header: [
			{ key: "purpose", label: "Purpose", type: "select", options: ASSET_MOVEMENT_PURPOSES, required: true },
			{ key: "transactionDate", label: "Transaction Date", type: "date", required: true },
		],
		tables: [
			{
				key: "assets",
				label: "Assets",
				columns: [
					asset,
					location("sourceLocationId", "Source Location"),
					location("targetLocationId", "Target Location"),
					employee("fromEmployeeId", "From Employee"),
					employee("toEmployeeId", "To Employee"),
				],
			},
		],
		priced: false,
		defaults: () => ({ purpose: "Transfer", transactionDate: today(), assets: [] }),
	},
	"Asset Repair": {
		header: [
			asset,
			{ key: "failureDate", label: "Failure Date", type: "date", required: true },
			{
				key: "repairStatus",
				label: "Repair Status",
				type: "select",
				options: ["Pending", "Completed"],
				required: true,
			},
			{ key: "completionDate", label: "Completion Date", type: "date" },
			{ key: "description", label: "Error Description", type: "text", section: "Details" },
			{ key: "actionsPerformed", label: "Actions Performed", type: "text", section: "Details" },
			{ ...costCenter, section: "Accounting" },
			{ key: "capitalizeRepairCost", label: "Capitalize Repair Cost", type: "check", section: "Accounting" },
			{
				key: "increaseInAssetLife",
				label: "Increase In Asset Life (Months)",
				type: "int",
				section: "Accounting",
			},
			{ key: "repairCost", label: "Repair Cost", type: "decimal", readOnly: true, section: "Accounting" },
		],
		tables: [
			{
				key: "invoices",
				label: "Purchase Invoices",
				columns: [
					{
						key: "purchaseInvoiceId",
						label: "Purchase Invoice",
						type: "link",
						link: "Purchase Invoice",
						pick: enabled,
						required: true,
					},
					{
						key: "expenseAccountId",
						label: "Expense Account",
						type: "link",
						link: "Account",
						pick: (option) => leaf(option) && option.rootType === "Expense",
						required: true,
					},
					{ key: "repairCost", label: "Repair Cost", type: "decimal", required: true },
				],
			},
			{ key: "stockItems", label: "Spare Parts", columns: consumedStockColumns },
		],
		priced: false,
		defaults: () => ({ failureDate: today(), repairStatus: "Pending", invoices: [], stockItems: [] }),
	},
	"Asset Maintenance Log": {
		header: [
			{ ...asset, readOnly: true },
			{
				key: "assetMaintenanceId",
				label: "Asset Maintenance",
				type: "link",
				link: "Asset Maintenance",
				readOnly: true,
			},
			{ key: "dueDate", label: "Due Date", type: "date", readOnly: true },
			{
				key: "maintenanceStatus",
				label: "Maintenance Status",
				type: "select",
				options: ["Planned", "Overdue", "Completed", "Cancelled"],
				required: true,
			},
			{ key: "completionDate", label: "Completion Date", type: "date" },
			{ key: "actionsPerformed", label: "Actions Performed", type: "text", section: "Details" },
		],
		tables: [],
		priced: false,
		defaults: () => ({ maintenanceStatus: "Planned" }),
	},
	"Asset Value Adjustment": {
		header: [
			asset,
			{ key: "date", label: "Date", type: "date", required: true },
			{ key: "currentAssetValue", label: "Current Asset Value", type: "decimal", readOnly: true },
			{ key: "newAssetValue", label: "New Asset Value", type: "decimal", required: true },
			{ key: "differenceAmount", label: "Difference Amount", type: "decimal", readOnly: true },
			{
				key: "differenceAccountId",
				label: "Difference Account",
				type: "link",
				link: "Account",
				pick: leaf,
				required: true,
				section: "Accounting",
			},
			{ ...costCenter, section: "Accounting" },
			{ key: "journalEntry", label: "Journal Entry", type: "data", readOnly: true, section: "Accounting" },
		],
		tables: [],
		priced: false,
		defaults: () => ({ date: today() }),
	},
	"Asset Capitalization": {
		header: [
			// A draft composite asset; any asset is listed, the API checks it.
			{ ...asset, key: "targetAssetId", label: "Target Asset", pick: () => true },
			{ key: "postingDate", label: "Posting Date", type: "date", required: true },
			{ ...costCenter },
			{
				key: "stockItemsTotal",
				label: "Stock Items Total",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
			{
				key: "assetItemsTotal",
				label: "Asset Items Total",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
			{
				key: "serviceItemsTotal",
				label: "Service Items Total",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
			{ key: "totalValue", label: "Total Value", type: "decimal", readOnly: true, section: "Totals" },
		],
		tables: [
			{ key: "stockItems", label: "Consumed Stock Items", columns: consumedStockColumns },
			{
				key: "assetItems",
				label: "Consumed Assets",
				columns: [asset, { key: "assetValue", label: "Asset Value", type: "decimal", readOnly: true }],
			},
			{
				key: "serviceItems",
				label: "Services",
				columns: [
					{
						key: "itemId",
						label: "Item",
						type: "link",
						link: "Item",
						pick: (option) => enabled(option) && option.isStockItem === false && !option.isFixedAsset,
						required: true,
					},
					{
						key: "expenseAccountId",
						label: "Expense Account",
						type: "link",
						link: "Account",
						pick: (option) => leaf(option) && option.rootType === "Expense",
						required: true,
					},
					{ key: "qty", label: "Quantity", type: "decimal", required: true, default: "1" },
					{ key: "rate", label: "Rate", type: "decimal", required: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ postingDate: today(), stockItems: [], assetItems: [], serviceItems: [] }),
	},
};
