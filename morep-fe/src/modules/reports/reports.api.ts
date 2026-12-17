import { apiRequest } from "../../api/client";
import {
	csvLine,
	type ReportField,
	type ReportFields,
	type ReportResult,
	type ReportRun,
	type SavedReport,
	type SavedReportInput,
} from "../../shared";

// The Report Builder and saved reports (docs/modules/report-builder.md in the API).
export interface ReportDoctype {
	doctype: string;
	kind: "master" | "document" | "custom";
}

const doctypePath = (doctype: string) => `/reports/doctypes/${encodeURIComponent(doctype)}`;

export const reportDoctypes = () => apiRequest<ReportDoctype[]>("/reports/doctypes", { auth: true });
export const reportFields = (doctype: string) =>
	apiRequest<ReportFields>(`${doctypePath(doctype)}/fields`, { auth: true });
export const runReport = (doctype: string, body: Partial<ReportRun>) =>
	apiRequest<ReportResult>(`${doctypePath(doctype)}/run`, { auth: true, method: "POST", body });

export const savedReports = () => apiRequest<SavedReport[]>("/reports", { auth: true });
export const savedReport = (id: string) => apiRequest<SavedReport>(`/reports/${id}`, { auth: true });
export const saveReport = (body: SavedReportInput, id?: string) =>
	apiRequest<SavedReport>(id ? `/reports/${id}` : "/reports", {
		auth: true,
		method: id ? "PUT" : "POST",
		body,
	});
export const deleteReport = (id: string) =>
	apiRequest<void>(`/reports/${id}`, { auth: true, method: "DELETE" });

// A cell as text: yes/no for checks, empty for nothing.
export const cell = (column: ReportField, value: unknown) =>
	value === null || value === undefined
		? ""
		: column.type === "check"
			? value
				? "Yes"
				: "No"
			: String(value);

// The rows as a CSV file, with the column labels as its header.
export const reportCsv = (columns: ReportField[], rows: Record<string, unknown>[]) =>
	[
		csvLine(columns.map((column) => column.label)),
		...rows.map((row) => csvLine(columns.map((column) => cell(column, row[column.key])))),
	].join("\r\n") + "\r\n";

export function download(text: string, name: string) {
	const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
	Object.assign(document.createElement("a"), { href: url, download: name }).click();
	URL.revokeObjectURL(url);
}
