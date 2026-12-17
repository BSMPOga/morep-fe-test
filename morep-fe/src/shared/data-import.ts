import { z } from "zod";

// Data Import (docs/modules/data-import.md). The API and the web app share these; keep both copies the same.

export const IMPORT_TYPES = ["Insert New Records", "Update Existing Records"] as const;
export type ImportType = (typeof IMPORT_TYPES)[number];
export const MAX_IMPORT_ROWS = 5000;

// Multipart fields arrive as text.
export const importOptionsSchema = z.object({
	importType: z.enum(IMPORT_TYPES).default("Insert New Records"),
	submitAfterImport: z
		.union([z.boolean(), z.enum(["true", "false", "1", "0", ""])])
		.default(false)
		.transform((value) => value === true || value === "true" || value === "1"),
});
export type ImportOptions = z.infer<typeof importOptionsSchema>;

// One record's outcome: the sheet rows it came from (the header is row 1), and its name or the error.
export interface ImportLogRow {
	rows: number[];
	success: boolean;
	name?: string;
	message?: string;
}

export interface DataImportResult {
	id: string;
	doctype: string;
	importType: ImportType;
	submitAfterImport: boolean;
	fileName: string;
	status: "Success" | "Partial Success" | "Error";
	total: number;
	imported: number;
	log: ImportLogRow[];
	createdAt: string;
}

// A column of the file: the field it fills ("customerGroupId", "items.qty", "custom.tier"), or why it is skipped.
export interface ImportColumn {
	header: string;
	field?: string;
	warning?: string;
}

export interface ImportPreview {
	columns: ImportColumn[];
	records: number;
	sample: Record<string, unknown>[];
}

// The lines of a CSV file with their sheet row numbers (1-based): quoted fields, commas and line breaks inside
// quotes, CRLF lines, a UTF-8 byte order mark. Blank lines are left out.
export function csvLines(text: string): { row: number; values: string[] }[] {
	const lines: { row: number; values: string[] }[] = [];
	let values: string[] = [];
	let field = "";
	let quoted = false;
	let line = 1;
	let start = 1;
	const end = () => {
		values.push(field);
		if (values.some((value) => value.trim())) lines.push({ row: start, values });
		values = [];
		field = "";
	};
	const source = text.replace(/^\uFEFF/, "");
	for (let i = 0; i < source.length; i++) {
		const c = source[i];
		if (quoted) {
			if (c === '"' && source[i + 1] === '"') {
				field += '"';
				i++;
			} else if (c === '"') quoted = false;
			else {
				if (c === "\n") line++;
				field += c;
			}
		} else if (c === '"') quoted = true;
		else if (c === ",") {
			values.push(field);
			field = "";
		} else if (c === "\n" || c === "\r") {
			if (c === "\r" && source[i + 1] === "\n") i++;
			end();
			line++;
			start = line;
		} else field += c;
	}
	end();
	return lines;
}

// One CSV line, quoting values that need it.
export const csvLine = (values: string[]) =>
	values.map((value) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)).join(",");
