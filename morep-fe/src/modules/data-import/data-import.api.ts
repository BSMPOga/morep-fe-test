import { apiDownload, apiRequest, apiUpload } from "../../api/client";
import type { DataImportResult, ImportPreview, ImportType } from "../../shared";

// Data Import (docs/modules/data-import.md in the API).
export interface ImportDoctype {
	doctype: string;
	kind: "master" | "document" | "custom";
	submittable: boolean;
}

const base = (doctype: string) => `/data-import/${encodeURIComponent(doctype)}`;
const form = (file: File, importType: ImportType, submitAfterImport: boolean) => {
	const data = new FormData();
	data.append("file", file);
	data.append("importType", importType);
	data.append("submitAfterImport", String(submitAfterImport));
	return data;
};

export const importDoctypes = () => apiRequest<ImportDoctype[]>("/data-import/doctypes", { auth: true });
export const pastImports = () => apiRequest<DataImportResult[]>("/data-import", { auth: true });
export const getImport = (id: string) =>
	apiRequest<DataImportResult>(`/data-import/${encodeURIComponent(id)}`, { auth: true });
export const downloadTemplate = (doctype: string) => apiDownload(`${base(doctype)}/template`);
export const previewImport = (doctype: string, file: File, importType: ImportType) =>
	apiUpload<ImportPreview>(`${base(doctype)}/preview`, form(file, importType, false));
export const runImport = (doctype: string, file: File, importType: ImportType, submitAfterImport: boolean) =>
	apiUpload<DataImportResult>(base(doctype), form(file, importType, submitAfterImport));
