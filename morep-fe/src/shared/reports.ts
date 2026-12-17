import { z } from "zod";
import type { Resource } from "./permissions";

// The Report Builder and saved reports (docs/modules/report-builder.md). The API and the web app share these; keep
// both copies the same.

export const REPORT_OPERATORS = [
	"=",
	"!=",
	">",
	"<",
	">=",
	"<=",
	"like",
	"not like",
	"is set",
	"is not set",
] as const;
export type ReportOperator = (typeof REPORT_OPERATORS)[number];
export const REPORT_AGGREGATES = ["Count", "Sum", "Average"] as const;
export const REPORT_TYPES = ["Report Builder", "Custom Report"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_PAGE_MAX = 500;
export const REPORT_EXPORT_MAX = 5000;

// The built-in reports a Custom Report can be saved from: slug -> title and the module whose read opens it.
export const BUILT_IN_REPORTS: Record<string, { title: string; resource: Resource }> = {
	"general-ledger": { title: "General Ledger", resource: "accounts" },
	"trial-balance": { title: "Trial Balance", resource: "accounts" },
	"profit-and-loss-statement": { title: "Profit and Loss Statement", resource: "accounts" },
	"balance-sheet": { title: "Balance Sheet", resource: "accounts" },
	"accounts-receivable": { title: "Accounts Receivable", resource: "accounts" },
	"accounts-payable": { title: "Accounts Payable", resource: "accounts" },
	"bank-reconciliation-statement": { title: "Bank Reconciliation Statement", resource: "accounts" },
	"stock-balance": { title: "Stock Balance", resource: "stock" },
	"stock-ledger": { title: "Stock Ledger", resource: "stock" },
	"stock-ageing": { title: "Stock Ageing", resource: "stock" },
	"stock-projected-qty": { title: "Stock Projected Qty", resource: "stock" },
	"work-order-summary": { title: "Work Order Summary", resource: "manufacturing" },
	"bom-stock-report": { title: "BOM Stock Report", resource: "manufacturing" },
	"bom-explorer": { title: "BOM Explorer", resource: "manufacturing" },
	"job-card-summary": { title: "Job Card Summary", resource: "manufacturing" },
	"downtime-analysis": { title: "Downtime Analysis", resource: "manufacturing" },
	"production-analytics": { title: "Production Analytics", resource: "manufacturing" },
	"project-summary": { title: "Project Summary", resource: "projects" },
	"daily-timesheet-summary": { title: "Daily Timesheet Summary", resource: "projects" },
	"timesheet-billing-summary": { title: "Timesheet Billing Summary", resource: "projects" },
	"delayed-tasks-summary": { title: "Delayed Tasks Summary", resource: "projects" },
};

const field = z.string().trim().min(1).max(140);

export const reportSettingsSchema = z.object({
	columns: z.array(field).min(1, "Pick at least one column").max(100),
	filters: z
		.array(
			z.object({
				field,
				operator: z.enum(REPORT_OPERATORS),
				value: z.string().trim().max(500).default(""),
			}),
		)
		.max(50)
		.default([]),
	sort: z.object({ field, order: z.enum(["asc", "desc"]).default("asc") }).nullish(),
	groupBy: z
		.object({
			field,
			aggregate: z.enum(REPORT_AGGREGATES).default("Count"),
			// The number field Sum and Average apply to.
			on: field.nullish(),
		})
		.nullish(),
	addTotalsRow: z.boolean().default(false),
});
export type ReportSettings = z.infer<typeof reportSettingsSchema>;

export const reportRunSchema = reportSettingsSchema.extend({
	limit: z.coerce.number().int().min(1).max(REPORT_EXPORT_MAX).default(100),
	offset: z.coerce.number().int().min(0).default(0),
});
export type ReportRun = z.infer<typeof reportRunSchema>;

// A built-in report's saved variant: its filter values and the columns it hides.
export const customReportSettingsSchema = z.object({
	filters: z.record(z.string(), z.unknown()).default({}),
	hiddenColumns: z.array(z.string().max(140)).max(100).default([]),
});
export type CustomReportSettings = z.infer<typeof customReportSettingsSchema>;

export const savedReportSchema = z.discriminatedUnion("reportType", [
	z.object({
		reportName: z.string().trim().min(1).max(140),
		reportType: z.literal("Report Builder"),
		referenceDoctype: z.string().trim().min(1).max(140),
		settings: reportSettingsSchema,
		roleIds: z.array(z.uuid()).max(50).default([]),
	}),
	z.object({
		reportName: z.string().trim().min(1).max(140),
		reportType: z.literal("Custom Report"),
		referenceReport: z.string().trim().min(1).max(140),
		settings: customReportSettingsSchema,
		roleIds: z.array(z.uuid()).max(50).default([]),
	}),
]);
export type SavedReportInput = z.infer<typeof savedReportSchema>;

export type ReportFieldType = "text" | "number" | "date" | "datetime" | "check" | "link";
export interface ReportField {
	key: string;
	label: string;
	type: ReportFieldType;
}
export interface ReportFields {
	fields: ReportField[];
	tables: { key: string; label: string; fields: ReportField[] }[];
}
export interface ReportResult {
	columns: ReportField[];
	rows: Record<string, unknown>[];
	total: number;
}
export interface SavedReport {
	id: string;
	name: string;
	reportType: ReportType;
	referenceDoctype: string | null;
	referenceReport: string | null;
	settings: ReportSettings | CustomReportSettings;
	roleIds: string[];
	createdById: string | null;
	canEdit: boolean;
	updatedAt: string;
}

// The totals row: each number column summed over the rows shown; other columns empty.
export function totalsRow(
	columns: ReportField[],
	rows: Record<string, unknown>[],
): Record<string, string | null> {
	return Object.fromEntries(
		columns.map((column) => {
			if (column.type !== "number") return [column.key, null];
			// Sum in hundred-thousandths, so decimals add without float drift.
			const scaled = rows.reduce<bigint>((sum, row) => {
				const value = Number(row[column.key]);
				return Number.isFinite(value) ? sum + BigInt(Math.round(value * 100_000)) : sum;
			}, 0n);
			const negative = scaled < 0n;
			const abs = negative ? -scaled : scaled;
			const fraction = (abs % 100_000n).toString().padStart(5, "0").replace(/0+$/, "");
			return [column.key, `${negative ? "-" : ""}${abs / 100_000n}${fraction ? `.${fraction}` : ""}`];
		}),
	);
}
