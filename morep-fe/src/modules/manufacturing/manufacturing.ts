import { BLANKET_ORDER_TYPES, MATERIAL_REQUEST_TYPES, RM_COST_AS_PER } from "../../shared";
import type { Field } from "../masters/definitions";
import { enabled, itemColumn, leaf, qtyColumn, today, uomColumn, type BuyingForm } from "../buying/buying";

// How the manufacturing forms and the material request lay out their fields. Costs, scaled items and quantities done
// are worked out by the API and shown read-only.

const warehouse = (key: string, label: string, extra: Partial<Field> = {}): Field => ({
	key,
	label,
	type: "link",
	link: "Warehouse",
	pick: leaf,
	...extra,
});
const bom = (key = "bomId", label = "BOM", extra: Partial<Field> = {}): Field => ({
	key,
	label,
	type: "link",
	link: "BOM",
	pick: enabled,
	...extra,
});
const shown = (key: string, label: string, section?: string): Field => ({
	key,
	label,
	type: "decimal",
	readOnly: true,
	section,
});

export const MANUFACTURING_FORMS: Record<string, BuyingForm> = {
	BOM: {
		header: [
			{ ...itemColumn, label: "Item" },
			{ key: "quantity", label: "Quantity", type: "decimal", required: true },
			{ key: "isActive", label: "Is Active", type: "check" },
			{ key: "isDefault", label: "Is Default", type: "check" },
			{ key: "withOperations", label: "With Operations", type: "check" },
			{ key: "isPhantomBom", label: "Is Phantom BOM", type: "check" },
			{ key: "processLossPercentage", label: "% Process Loss", type: "decimal" },
			{ key: "routingId", label: "Routing", type: "link", link: "Routing", section: "Operations" },
			{
				key: "rmCostAsPer",
				label: "Rate Of Materials Based On",
				type: "select",
				options: RM_COST_AS_PER,
				section: "Costing",
			},
			{
				key: "buyingPriceListId",
				label: "Price List",
				type: "link",
				link: "Price List",
				pick: (option) => enabled(option) && Boolean(option.buying),
				section: "Costing",
			},
			shown("rawMaterialCost", "Raw Material Cost", "Costing"),
			shown("operatingCost", "Operating Cost", "Costing"),
			shown("scrapMaterialCost", "Scrap Material Cost", "Costing"),
			shown("totalCost", "Total Cost", "Costing"),
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					itemColumn,
					qtyColumn,
					uomColumn,
					{ key: "rate", label: "Rate", type: "decimal" },
					bom("bomId", "BOM No"),
					warehouse("sourceWarehouseId", "Source Warehouse"),
					{ key: "allowAlternativeItem", label: "Allow Alternative Item", type: "check" },
					{ key: "amount", label: "Amount", type: "decimal", readOnly: true },
				],
			},
			{
				key: "operations",
				label: "Operations",
				columns: [
					{ key: "operationId", label: "Operation", type: "link", link: "Operation", required: true },
					{ key: "workstationId", label: "Workstation", type: "link", link: "Workstation" },
					// Blank: the operation's sub-operations' time.
					{ key: "timeInMins", label: "Operation Time (mins)", type: "decimal" },
					{ key: "operatingCost", label: "Operating Cost", type: "decimal", readOnly: true },
				],
			},
			{
				key: "scrapItems",
				label: "Scrap Items",
				columns: [
					itemColumn,
					{ key: "stockQty", label: "Qty", type: "decimal", required: true },
					{ key: "rate", label: "Rate", type: "decimal" },
					{ key: "amount", label: "Amount", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({
			quantity: "1",
			isActive: true,
			isDefault: true,
			withOperations: false,
			rmCostAsPer: "Valuation Rate",
			items: [],
			operations: [],
			scrapItems: [],
		}),
	},
	"Work Order": {
		header: [
			{ ...itemColumn, key: "productionItemId", label: "Item To Manufacture" },
			bom("bomId", "BOM No", { required: true }),
			{ key: "qty", label: "Qty To Manufacture", type: "decimal", required: true },
			{ key: "plannedStartDate", label: "Planned Start Date", type: "date", required: true },
			{ key: "useMultiLevelBom", label: "Use Multi-Level BOM", type: "check" },
			{ key: "projectId", label: "Project", type: "link", link: "Project" },
			warehouse("sourceWarehouseId", "Source Warehouse", { section: "Warehouses" }),
			warehouse("wipWarehouseId", "Work-in-Progress Warehouse", { section: "Warehouses" }),
			warehouse("fgWarehouseId", "Target Warehouse", { section: "Warehouses" }),
			warehouse("scrapWarehouseId", "Scrap Warehouse", { section: "Warehouses" }),
			shown("materialTransferredForManufacturing", "Material Transferred for Manufacturing", "Progress"),
			shown("producedQty", "Manufactured Qty", "Progress"),
			shown("processLossQty", "Process Loss Qty", "Progress"),
			shown("plannedOperatingCost", "Planned Operating Cost", "Progress"),
			shown("actualOperatingCost", "Actual Operating Cost", "Progress"),
		],
		tables: [
			{
				key: "items",
				label: "Required Items",
				columns: [
					// Rows come from the BOM; only their source warehouse is chosen here.
					itemColumn,
					warehouse("sourceWarehouseId", "Source Warehouse"),
					{ key: "requiredQty", label: "Required Qty", type: "decimal", readOnly: true },
					{ key: "transferredQty", label: "Transferred Qty", type: "decimal", readOnly: true },
					{ key: "consumedQty", label: "Consumed Qty", type: "decimal", readOnly: true },
				],
			},
			{
				key: "operations",
				label: "Operations",
				readOnly: true,
				columns: [
					{ key: "operationId", label: "Operation", type: "link", link: "Operation" },
					{ key: "workstationId", label: "Workstation", type: "link", link: "Workstation" },
					{ key: "timeInMins", label: "Operation Time (mins)", type: "decimal" },
					{ key: "plannedStartTime", label: "Planned Start Time", type: "datetime" },
					{ key: "plannedEndTime", label: "Planned End Time", type: "datetime" },
					{ key: "completedQty", label: "Completed Qty", type: "decimal" },
					{ key: "actualTimeInMins", label: "Actual Time (mins)", type: "decimal" },
				],
			},
		],
		priced: false,
		defaults: () => ({ plannedStartDate: today(), useMultiLevelBom: true, items: [], operations: [] }),
	},
	"Job Card": {
		header: [
			{ key: "workOrderId", label: "Work Order", type: "link", link: "Work Order", readOnly: true },
			{ key: "operationId", label: "Operation", type: "link", link: "Operation", readOnly: true },
			{ key: "workstationId", label: "Workstation", type: "link", link: "Workstation", readOnly: true },
			shown("forQuantity", "Qty To Manufacture"),
			shown("totalCompletedQty", "Total Completed Qty"),
			shown("totalTimeInMins", "Total Time in Mins"),
		],
		tables: [
			{
				key: "timeLogs",
				label: "Time Logs",
				columns: [
					{ key: "fromTime", label: "From Time", type: "datetime", required: true },
					{ key: "toTime", label: "To Time", type: "datetime", required: true },
					{ key: "completedQty", label: "Completed Qty", type: "decimal" },
					{ key: "timeInMins", label: "Time In Mins", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ timeLogs: [] }),
	},
	"Production Plan": {
		header: [
			{ key: "postingDate", label: "Posting Date", type: "date", required: true },
			warehouse("forWarehouseId", "Raw Materials Warehouse"),
		],
		tables: [
			{
				key: "items",
				label: "Assembly Items",
				columns: [
					itemColumn,
					bom(),
					{ key: "plannedQty", label: "Planned Qty", type: "decimal", required: true },
					warehouse("warehouseId", "Finished Goods Warehouse"),
					{ key: "plannedStartDate", label: "Planned Start Date", type: "date" },
				],
			},
			{
				key: "materialItems",
				label: "Raw Materials",
				readOnly: true,
				columns: [
					itemColumn,
					{ key: "requiredQty", label: "Required Qty", type: "decimal" },
					{ key: "projectedQty", label: "Projected Qty", type: "decimal" },
					{ key: "quantity", label: "Quantity To Request", type: "decimal" },
				],
			},
		],
		priced: false,
		defaults: () => ({ postingDate: today(), items: [], materialItems: [] }),
	},
	"Material Request": {
		header: [
			{
				key: "materialRequestType",
				label: "Purpose",
				type: "select",
				options: MATERIAL_REQUEST_TYPES,
				required: true,
			},
			{ key: "transactionDate", label: "Transaction Date", type: "date", required: true },
			{ key: "scheduleDate", label: "Required By", type: "date" },
			warehouse("setWarehouseId", "Set Target Warehouse"),
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					itemColumn,
					qtyColumn,
					uomColumn,
					warehouse("warehouseId", "Warehouse"),
					{ key: "scheduleDate", label: "Required By", type: "date" },
					{ key: "orderedQty", label: "Ordered Qty", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ materialRequestType: "Purchase", transactionDate: today(), items: [] }),
	},
	"Subcontracting Order": {
		header: [
			{ key: "supplierId", label: "Supplier", type: "link", link: "Supplier", pick: enabled, required: true },
			{ key: "transactionDate", label: "Date", type: "date", required: true },
			warehouse("supplierWarehouseId", "Supplier Warehouse", { required: true }),
			shown("totalAmount", "Total"),
		],
		tables: [
			{
				key: "items",
				label: "Services",
				columns: [
					{ ...itemColumn, label: "Finished Good" },
					bom(),
					qtyColumn,
					{ key: "rate", label: "Service Rate", type: "decimal", required: true },
					warehouse("warehouseId", "Accepted Warehouse", { required: true }),
					{ key: "receivedQty", label: "Received Qty", type: "decimal", readOnly: true },
				],
			},
			{
				// The materials come from the BOMs on save; only where each is sent from is chosen here.
				key: "suppliedItems",
				label: "Supplied Items",
				columns: [
					itemColumn,
					warehouse("sourceWarehouseId", "Source Warehouse"),
					{ key: "requiredQty", label: "Required Qty", type: "decimal", readOnly: true },
					{ key: "suppliedQty", label: "Supplied Qty", type: "decimal", readOnly: true },
					{ key: "consumedQty", label: "Consumed Qty", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ transactionDate: today(), items: [], suppliedItems: [] }),
	},
	"Subcontracting Receipt": {
		header: [
			{
				key: "subcontractingOrderId",
				label: "Subcontracting Order",
				type: "link",
				link: "Subcontracting Order",
				readOnly: true,
			},
			{ key: "postingDate", label: "Posting Date", type: "date", required: true },
			shown("totalAmount", "Total"),
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					{ ...itemColumn, readOnly: true },
					qtyColumn,
					warehouse("warehouseId", "Accepted Warehouse"),
					{ key: "rmCostPerQty", label: "Raw Material Cost Per Qty", type: "decimal", readOnly: true },
					{ key: "serviceCostPerQty", label: "Service Cost Per Qty", type: "decimal", readOnly: true },
					{ key: "amount", label: "Amount", type: "decimal", readOnly: true },
				],
			},
			{
				key: "suppliedItems",
				label: "Consumed Materials",
				readOnly: true,
				columns: [
					itemColumn,
					{ key: "qty", label: "Consumed Qty", type: "decimal" },
					{ key: "amount", label: "Amount", type: "decimal" },
				],
			},
		],
		priced: false,
		defaults: () => ({ postingDate: today(), items: [], suppliedItems: [] }),
	},
	"Blanket Order": {
		header: [
			{
				key: "blanketOrderType",
				label: "Order Type",
				type: "select",
				options: BLANKET_ORDER_TYPES,
				required: true,
			},
			{ key: "customerId", label: "Customer", type: "link", link: "Customer", pick: enabled },
			{ key: "supplierId", label: "Supplier", type: "link", link: "Supplier", pick: enabled },
			{ key: "fromDate", label: "From Date", type: "date", required: true },
			{ key: "toDate", label: "To Date", type: "date", required: true },
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					itemColumn,
					qtyColumn,
					{ key: "rate", label: "Rate", type: "decimal", required: true },
					{ key: "orderedQty", label: "Ordered Qty", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ blanketOrderType: "Selling", fromDate: today(), toDate: today(), items: [] }),
	},
	"Sales Forecast": {
		header: [
			{ key: "fromDate", label: "From Date", type: "date", required: true },
			{ key: "toDate", label: "To Date", type: "date", required: true },
			warehouse("warehouseId", "Warehouse"),
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					itemColumn,
					{ key: "deliveryDate", label: "Delivery Date", type: "date", required: true },
					{ key: "forecastQty", label: "Forecast Qty", type: "decimal", required: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ fromDate: today(), toDate: today(), items: [] }),
	},
	"Master Production Schedule": {
		header: [
			{ key: "fromDate", label: "From Date", type: "date", required: true },
			{ key: "toDate", label: "To Date", type: "date", required: true },
			warehouse("warehouseId", "Warehouse"),
		],
		tables: [
			{
				// Worked out on save from the sales orders and forecasts in the period.
				key: "items",
				label: "Items",
				readOnly: true,
				columns: [
					itemColumn,
					bom(),
					{ key: "deliveryDate", label: "Delivery Date", type: "date" },
					{ key: "salesOrderQty", label: "Sales Order Qty", type: "decimal" },
					{ key: "forecastQty", label: "Forecast Qty", type: "decimal" },
					{ key: "plannedQty", label: "Planned Qty", type: "decimal" },
				],
			},
		],
		priced: false,
		defaults: () => ({ fromDate: today(), toDate: today(), items: [] }),
	},
};
