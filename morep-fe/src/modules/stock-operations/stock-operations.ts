import {
	DISTRIBUTE_CHARGES_BASED_ON,
	LANDED_COST_RECEIPT_TYPES,
	PICK_LIST_PURPOSES,
	QI_REFERENCE_TYPES,
	QI_STATUSES,
	SHIPMENT_PARTY_TYPES,
	type StockOperationsDoctype,
} from "../../shared";
import type { MasterOption } from "../masters/masters.api";
import type { Field } from "../masters/definitions";
import { itemColumn, leaf, today, type BuyingForm } from "../buying/buying";
import { batchColumn, serialColumn } from "../stock/stock";

// The stock operations forms: quality inspections, landed cost vouchers, pick lists, packing slips and shipments.
// Statuses, charges, locations, weights and values are worked out by the API.

const live = (option: MasterOption) => option.docstatus !== 2;
const draft = (option: MasterOption) => option.docstatus === 0;
const submitted = (option: MasterOption) => option.docstatus === 1;
const date = (key: string, label: string): Field => ({ key, label, type: "date", required: true });
const readOnly = (key: string, label: string, type: Field["type"] = "decimal", section?: string): Field => ({
	key,
	label,
	type,
	readOnly: true,
	...(section ? { section } : {}),
});
const warehouse = (key: string, label: string): Field => ({
	key,
	label,
	type: "link",
	link: "Warehouse",
	pick: leaf,
});

// One end of a shipment: who (the company, a customer or a supplier), where, and whom to call.
const end = (side: "pickup" | "delivery", label: string): Field[] => {
	const type = side === "pickup" ? "pickupFromType" : "deliveryToType";
	return [
		{ key: type, label: `${label} From/To`, type: "select", options: SHIPMENT_PARTY_TYPES, section: label },
		{ key: `${side}PartyId`, label: `${label} Party`, type: "link", linkBy: type, section: label },
		{ key: `${side}Address`, label: `${label} Address`, type: "text", section: label },
		{ key: `${side}ContactName`, label: `${label} Contact`, type: "data", section: label },
		{ key: `${side}ContactPhone`, label: `${label} Phone`, type: "data", section: label },
		{ key: `${side}ContactEmail`, label: `${label} Email`, type: "data", section: label },
	];
};

export const STOCK_OPERATIONS_FORMS: Record<StockOperationsDoctype, BuyingForm> = {
	"Quality Inspection": {
		header: [
			{
				key: "referenceType",
				label: "Reference Type",
				type: "select",
				options: QI_REFERENCE_TYPES,
				required: true,
			},
			{
				key: "referenceId",
				label: "Reference Name",
				type: "link",
				linkBy: "referenceType",
				pick: live,
				required: true,
			},
			{ ...itemColumn, required: true },
			{ ...batchColumn, label: "Batch No" },
			date("reportDate", "Report Date"),
			{ key: "sampleSize", label: "Sample Size", type: "decimal" },
			{ key: "inspectedBy", label: "Inspected By", type: "data" },
			{
				key: "templateId",
				label: "Quality Inspection Template",
				type: "link",
				link: "Quality Inspection Template",
			},
			readOnly("inspectionType", "Inspection Type", "data"),
			{ key: "manualInspection", label: "Manual Inspection", type: "check", section: "Result" },
			{ key: "status", label: "Status", type: "select", options: QI_STATUSES, section: "Result" },
			readOnly("result", "Result", "data", "Result"),
			{ key: "remarks", label: "Remarks", type: "text", section: "Result" },
		],
		tables: [
			{
				key: "readings",
				label: "Readings",
				columns: [
					{
						key: "parameterId",
						label: "Parameter",
						type: "link",
						link: "Quality Inspection Parameter",
						required: true,
					},
					{ key: "numeric", label: "Numeric", type: "check" },
					{ key: "minValue", label: "Min", type: "data" },
					{ key: "maxValue", label: "Max", type: "data" },
					{ key: "value", label: "Acceptance Value", type: "data" },
					{ key: "reading", label: "Readings (one per line)", type: "text" },
					{ key: "manualInspection", label: "Manual", type: "check" },
					{ key: "status", label: "Status", type: "select", options: QI_STATUSES },
				],
			},
		],
		priced: false,
		defaults: () => ({ referenceType: "Purchase Receipt", reportDate: today(), readings: [] }),
	},
	"Landed Cost Voucher": {
		header: [
			date("postingDate", "Posting Date"),
			{
				key: "distributeChargesBasedOn",
				label: "Distribute Charges Based On",
				type: "select",
				options: DISTRIBUTE_CHARGES_BASED_ON,
				required: true,
			},
			readOnly("totalTaxesAndCharges", "Total Taxes and Charges", "decimal", "Totals"),
		],
		tables: [
			{
				key: "receipts",
				label: "Purchase Receipts",
				columns: [
					{
						key: "receiptDocumentType",
						label: "Receipt Document Type",
						type: "select",
						options: LANDED_COST_RECEIPT_TYPES,
						required: true,
					},
					{
						key: "receiptDocumentId",
						label: "Receipt Document",
						type: "link",
						linkBy: "receiptDocumentType",
						pick: submitted,
						required: true,
					},
					{ key: "grandTotal", label: "Grand Total", type: "decimal", readOnly: true },
				],
			},
			{
				key: "items",
				label: "Purchase Receipt Items",
				columns: [
					{ ...itemColumn, readOnly: true },
					{ ...warehouse("warehouseId", "Warehouse"), readOnly: true },
					readOnly("qty", "Qty"),
					readOnly("amount", "Amount"),
					{ key: "applicableCharges", label: "Applicable Charges", type: "decimal" },
					readOnly("onHandCharges", "On Stock"),
					readOnly("usedCharges", "Expensed"),
				],
			},
			{
				key: "taxes",
				label: "Taxes and Charges",
				columns: [
					{
						key: "expenseAccountId",
						label: "Expense Account",
						type: "link",
						link: "Account",
						pick: (option) => leaf(option) && option.accountType !== "Stock",
						required: true,
					},
					{ key: "description", label: "Description", type: "data" },
					{ key: "amount", label: "Amount", type: "decimal", required: true },
				],
			},
		],
		priced: false,
		defaults: () => ({
			postingDate: today(),
			distributeChargesBasedOn: "Qty",
			receipts: [],
			items: [],
			taxes: [],
		}),
	},
	"Pick List": {
		header: [
			{ key: "purpose", label: "Purpose", type: "select", options: PICK_LIST_PURPOSES, required: true },
			{ key: "customerId", label: "Customer", type: "link", link: "Customer" },
			{ ...warehouse("parentWarehouseId", "Warehouse"), pick: undefined },
			{ key: "pickManually", label: "Pick Manually", type: "check" },
		],
		tables: [
			{
				key: "items",
				label: "Item Locations",
				columns: [
					itemColumn,
					warehouse("warehouseId", "Warehouse"),
					{ key: "qty", label: "Qty", type: "decimal", required: true },
					{ key: "uomId", label: "UOM", type: "link", link: "UOM" },
					batchColumn,
					serialColumn,
					{ key: "pickedQty", label: "Picked Qty", type: "decimal" },
					readOnly("deliveredQty", "Delivered Qty"),
				],
			},
		],
		priced: false,
		defaults: () => ({ purpose: "Delivery", items: [] }),
	},
	"Packing Slip": {
		header: [
			{
				key: "deliveryNoteId",
				label: "Delivery Note",
				type: "link",
				link: "Delivery Note",
				pick: draft,
				required: true,
			},
			{ key: "fromCaseNo", label: "From Package No.", type: "int" },
			{ key: "toCaseNo", label: "To Package No.", type: "int" },
			readOnly("netWeightPkg", "Net Weight", "decimal", "Package Weight Details"),
			{ key: "grossWeightPkg", label: "Gross Weight", type: "decimal", section: "Package Weight Details" },
			{ ...readOnly("weightUomId", "Weight UOM", "link", "Package Weight Details"), link: "UOM" },
		],
		tables: [
			{
				key: "items",
				label: "Items",
				columns: [
					itemColumn,
					{ key: "qty", label: "Quantity", type: "decimal", required: true },
					{ key: "netWeight", label: "Net Weight", type: "decimal" },
					{ key: "weightUomId", label: "Weight UOM", type: "link", link: "UOM" },
					{ key: "description", label: "Description", type: "data" },
				],
			},
		],
		priced: false,
		defaults: () => ({ items: [] }),
	},
	Shipment: {
		header: [
			date("pickupDate", "Pickup Date"),
			{ key: "pickupFrom", label: "Pickup From", type: "data" },
			{ key: "pickupTo", label: "Pickup To", type: "data" },
			{ key: "shipmentType", label: "Shipment Type", type: "select", options: ["Goods", "Documents"] },
			{ key: "pickupType", label: "Pickup Type", type: "select", options: ["Pickup", "Self delivery"] },
			{ key: "descriptionOfContent", label: "Description of Content", type: "text" },
			{ key: "valueOfGoods", label: "Value of Goods", type: "decimal" },
			readOnly("totalWeight", "Total Weight (kg)"),
			...end("pickup", "Pickup"),
			...end("delivery", "Delivery"),
			readOnly("carrier", "Carrier", "data", "Shipment Information"),
			readOnly("awbNumber", "AWB Number", "data", "Shipment Information"),
			readOnly("shipmentAmount", "Shipment Amount", "decimal", "Shipment Information"),
			readOnly("trackingStatus", "Tracking Status", "data", "Shipment Information"),
		],
		tables: [
			{
				key: "deliveryNotes",
				label: "Shipment Delivery Notes",
				columns: [
					{
						key: "deliveryNoteId",
						label: "Delivery Note",
						type: "link",
						link: "Delivery Note",
						pick: submitted,
						required: true,
					},
					readOnly("grandTotal", "Grand Total"),
				],
			},
			{
				key: "parcels",
				label: "Shipment Parcels",
				columns: [
					{ key: "length", label: "Length (cm)", type: "decimal", required: true },
					{ key: "width", label: "Width (cm)", type: "decimal", required: true },
					{ key: "height", label: "Height (cm)", type: "decimal", required: true },
					{ key: "weight", label: "Weight (kg)", type: "decimal", required: true },
					{ key: "count", label: "Count", type: "int" },
				],
			},
		],
		priced: false,
		defaults: () => ({
			pickupFromType: "Company",
			deliveryToType: "Customer",
			pickupDate: today(),
			pickupFrom: "09:00",
			pickupTo: "17:00",
			shipmentType: "Goods",
			pickupType: "Pickup",
			deliveryNotes: [],
			parcels: [],
		}),
	},
};
