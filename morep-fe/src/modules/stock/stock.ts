import { STOCK_ENTRY_PURPOSES, STOCK_RECONCILIATION_PURPOSES, type StockDoctype } from "../../shared";
import type { MasterOption } from "../masters/masters.api";
import type { Field } from "../masters/definitions";
import {
	enabled,
	itemColumn,
	leaf,
	priced,
	qtyColumn,
	supplierField,
	today,
	uomColumn,
	type BuyingForm,
} from "../buying/buying";
import { customerField, sellingForm } from "../selling/selling";

// How the stock forms lay out their fields. Receipts and delivery notes are priced like the buying and selling
// documents; stock entries and reconciliations are not. Rows of a batch item take a batch, rows of a serial item
// their serial numbers, one per line.

export const batchColumn: Field = {
	key: "batchId",
	label: "Batch",
	type: "link",
	link: "Batch",
	pick: (option: MasterOption) => enabled(option),
};
export const serialColumn: Field = { key: "serialNos", label: "Serial Nos", type: "text" };
const warehouse = (key: string, label: string, extra: Partial<Field> = {}): Field => ({
	key,
	label,
	type: "link",
	link: "Warehouse",
	pick: leaf,
	...extra,
});
const stockItem: Field = { ...itemColumn, pick: (option) => enabled(option) && option.isStockItem !== false };
// Splits the rows over the items' putaway rules on save.
const putaway: Field = { key: "applyPutawayRule", label: "Apply Putaway Rule", type: "check" };
const posting: Field = { key: "postingDate", label: "Posting Date", type: "date", required: true };
const isReturn: Field = { key: "isReturn", label: "Is Return", type: "check", readOnly: true };
const differenceAccount: Field = {
	key: "expenseAccountId",
	label: "Difference Account",
	type: "link",
	link: "Account",
	pick: (option) => leaf(option) && option.accountType !== "Stock",
};

export const STOCK_FORMS: Record<StockDoctype, BuyingForm> = {
	"Purchase Receipt": priced(
		[batchColumn, serialColumn],
		[supplierField, posting, isReturn, putaway],
		() => ({
			postingDate: today(),
		}),
	),
	"Delivery Note": sellingForm([batchColumn, serialColumn], [customerField, posting, isReturn], () => ({
		postingDate: today(),
	})),
	"Stock Entry": {
		header: [
			{
				key: "purpose",
				label: "Purpose",
				type: "select",
				options: STOCK_ENTRY_PURPOSES,
				required: true,
			},
			posting,
			warehouse("fromWarehouseId", "Default Source Warehouse"),
			warehouse("toWarehouseId", "Default Target Warehouse"),
			putaway,
			{ key: "inspectionRequired", label: "Inspection Required", type: "check" },
			{ key: "workOrderId", label: "Work Order", type: "link", link: "Work Order", readOnly: true },
			{ key: "projectId", label: "Project", type: "link", link: "Project" },
			{ key: "fgCompletedQty", label: "For Quantity", type: "decimal" },
			{ key: "remarks", label: "Remarks", type: "text", section: "More Info" },
			{
				key: "totalOutgoingValue",
				label: "Total Outgoing Value",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
			{
				key: "totalIncomingValue",
				label: "Total Incoming Value",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
			{
				key: "valueDifference",
				label: "Value Difference",
				type: "decimal",
				readOnly: true,
				section: "Totals",
			},
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					stockItem,
					warehouse("sWarehouseId", "Source Warehouse"),
					warehouse("tWarehouseId", "Target Warehouse"),
					qtyColumn,
					uomColumn,
					{ key: "basicRate", label: "Basic Rate", type: "decimal" },
					batchColumn,
					serialColumn,
					differenceAccount,
					{ key: "isFinishedItem", label: "Is Finished Item", type: "check" },
					{ key: "isScrapItem", label: "Is Scrap Item", type: "check" },
					{ key: "amount", label: "Amount", type: "decimal", readOnly: true },
				],
			},
			{
				key: "additionalCosts",
				label: "Additional Costs",
				columns: [
					{
						key: "expenseAccountId",
						label: "Expense Account",
						type: "link",
						link: "Account",
						pick: leaf,
						required: true,
					},
					{ key: "description", label: "Description", type: "data" },
					{ key: "amount", label: "Amount", type: "decimal", required: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ purpose: "Material Receipt", postingDate: today(), items: [], additionalCosts: [] }),
	},
	"Stock Reconciliation": {
		header: [
			{
				key: "purpose",
				label: "Purpose",
				type: "select",
				options: STOCK_RECONCILIATION_PURPOSES,
				required: true,
			},
			posting,
			{ ...differenceAccount, section: "Accounting" },
			{
				key: "costCenterId",
				label: "Cost Center",
				type: "link",
				link: "Cost Center",
				pick: leaf,
				section: "Accounting",
			},
			{
				key: "differenceAmount",
				label: "Difference Amount",
				type: "decimal",
				readOnly: true,
				section: "Accounting",
			},
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					stockItem,
					warehouse("warehouseId", "Warehouse", { required: true }),
					{ key: "qty", label: "Quantity", type: "decimal", required: true },
					{ key: "valuationRate", label: "Valuation Rate", type: "decimal", required: true },
					batchColumn,
					serialColumn,
					{ key: "currentQty", label: "Current Qty", type: "decimal", readOnly: true },
					{ key: "amountDifference", label: "Amount Difference", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ purpose: "Stock Reconciliation", postingDate: today(), items: [] }),
	},
};
