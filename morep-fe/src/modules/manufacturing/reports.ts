import type { Field } from "../masters/definitions";
import type { ProjectsReport } from "../projects/reports";

// The manufacturing reports, shown by the same page as the project reports (their rows come from /manufacturing).
const range: Field[] = [
	{ key: "fromDate", label: "From Date", type: "date" },
	{ key: "toDate", label: "To Date", type: "date" },
];
const bomFilter: Field = { key: "bomId", label: "BOM", type: "link", link: "BOM", required: true };
const qty = (key: string, label: string) => ({ key, label, numeric: true });
const endpoint = "/manufacturing/reports";

export const MANUFACTURING_REPORTS: ProjectsReport[] = [
	{
		key: "work-order-summary",
		title: "Work Order Summary",
		slug: "work-order-summary",
		endpoint,
		filters: [],
		columns: [
			{ key: "workOrder", label: "Work Order" },
			{ key: "item", label: "Item" },
			{ key: "status", label: "Status" },
			qty("qty", "Qty To Manufacture"),
			qty("producedQty", "Manufactured Qty"),
			qty("age", "Age (Days)"),
			qty("leadTime", "Lead Time (Days)"),
		],
	},
	{
		key: "bom-stock-report",
		title: "BOM Stock Report",
		slug: "bom-stock-report",
		endpoint,
		filters: [bomFilter, { key: "warehouseId", label: "Warehouse", type: "link", link: "Warehouse" }],
		columns: [
			{ key: "item", label: "Item" },
			qty("requiredQty", "Required Per Unit"),
			qty("inStock", "In Stock"),
			qty("buildable", "Enough Parts To Build"),
		],
	},
	{
		key: "bom-explorer",
		title: "BOM Explorer",
		slug: "bom-explorer",
		endpoint,
		filters: [bomFilter],
		columns: [
			qty("level", "Level"),
			{ key: "item", label: "Item" },
			qty("qty", "Qty"),
			{ key: "bom", label: "BOM" },
		],
	},
	{
		key: "job-card-summary",
		title: "Job Card Summary",
		slug: "job-card-summary",
		endpoint,
		filters: [],
		columns: [
			{ key: "jobCard", label: "Job Card" },
			{ key: "workOrder", label: "Work Order" },
			{ key: "operation", label: "Operation" },
			{ key: "workstation", label: "Workstation" },
			{ key: "status", label: "Status" },
			qty("forQuantity", "Qty To Manufacture"),
			qty("completedQty", "Completed Qty"),
			qty("timeInMins", "Time (mins)"),
		],
	},
	{
		key: "downtime-analysis",
		title: "Downtime Analysis",
		slug: "downtime-analysis",
		endpoint,
		filters: range,
		columns: [
			{ key: "workstation", label: "Workstation" },
			qty("entries", "Entries"),
			qty("minutes", "Minutes"),
		],
	},
	{
		key: "production-analytics",
		title: "Production Analytics",
		slug: "production-analytics",
		endpoint,
		filters: range,
		columns: [{ key: "item", label: "Item" }, { key: "month", label: "Month" }, qty("qty", "Produced Qty")],
	},
];
