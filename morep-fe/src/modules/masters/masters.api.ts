import type { MasterDoctype } from "../../shared";
import { apiRequest, listParams } from "../../api/client";
import type { LinkDoctype } from "./definitions";

export type MasterRow = Record<string, unknown> & { id: string; name: string; createdAt?: string };
// Links hold the id; the name is what people see.
export interface MasterOption {
	id: string;
	name: string;
	isGroup?: boolean;
	disabled?: boolean;
	enabled?: boolean;
	rootType?: string;
	accountType?: string | null;
	buying?: boolean;
	selling?: boolean;
	stockUomId?: string;
	isFixedAsset?: boolean;
	isStockItem?: boolean;
	hasBatchNo?: boolean;
	hasSerialNo?: boolean;
	itemId?: string;
	expiryDate?: string | null;
	// A document option's state: 0 draft, 1 submitted, 2 cancelled.
	docstatus?: number;
}

const path = (doctype: MasterDoctype, id?: string) =>
	`/masters/${encodeURIComponent(doctype)}${id === undefined ? "" : `/${encodeURIComponent(id)}`}`;

// Links that are not masters search through routes of their own. Document links search the list's page route.
const OPTION_PATHS: Partial<Record<LinkDoctype, string>> = {
	Asset: "/assets/options",
	User: "/users/options",
	Role: "/roles/options",
};
const DOCUMENT_LINKS = new Set<LinkDoctype>([
	"Purchase Invoice",
	"Purchase Receipt",
	"BOM",
	"Work Order",
	"Sales Invoice",
	"Journal Entry",
	"Payment Entry",
	"Delivery Note",
	"Stock Entry",
	"Subcontracting Order",
]);

// A document offered as a link option: only submitted ones can be picked, unless the field picks by docstatus
// (an inspection of a draft receipt, a packing slip of a draft delivery note).
const asOption = (row: MasterOption & { docstatus?: number }): MasterOption =>
	row.docstatus === undefined
		? row
		: { id: row.id, name: row.name, docstatus: row.docstatus, disabled: row.docstatus !== 1 };

export const getMaster = (doctype: MasterDoctype, id: string) =>
	apiRequest<MasterRow>(path(doctype, id), { auth: true });

// One page of a master list (or one tree level), filtered and sorted by the server.
export const pageMasters = (
	doctype: MasterDoctype,
	query: {
		offset?: number;
		limit?: number;
		order?: string;
		parent?: string;
		filters?: Record<string, string>;
	},
) =>
	apiRequest<{ rows: MasterRow[]; total: number }>(`${path(doctype)}/page?${listParams(query)}`, {
		auth: true,
	});

export interface OptionSearch {
	q?: string;
	offset?: number;
	limit?: number;
	ids?: string[];
}

// A picker's search: rows whose name contains `q`, a page at a time; or, with `ids`, those rows (a saved value's
// name). Read fresh each time, so a renamed, disabled or submitted row shows as it is now.
export async function searchOptions(doctype: LinkDoctype, search: OptionSearch): Promise<MasterOption[]> {
	const params = new URLSearchParams();
	if (search.ids) params.set("ids", search.ids.join(","));
	else if (search.q?.trim()) params.set(DOCUMENT_LINKS.has(doctype) ? "name" : "q", search.q.trim());
	params.set("offset", String(search.offset ?? 0));
	params.set("limit", String(search.limit ?? search.ids?.length ?? 50));
	if (DOCUMENT_LINKS.has(doctype)) {
		const page = await apiRequest<{ rows: (MasterOption & { docstatus: number })[] }>(
			`/documents/${encodeURIComponent(doctype)}/page?${params}`,
			{ auth: true },
		);
		return page.rows.map(asOption);
	}
	const url = OPTION_PATHS[doctype] ?? `${path(doctype as MasterDoctype)}/options`;
	return (await apiRequest<MasterOption[]>(`${url}?${params}`, { auth: true })).map(asOption);
}

// Given rows by id, for showing saved links by name or reading their flags. Asks in chunks the server accepts.
export async function optionsByIds(doctype: LinkDoctype, ids: string[]): Promise<MasterOption[]> {
	const unique = [...new Set(ids.filter(Boolean))];
	const chunks = Array.from({ length: Math.ceil(unique.length / 200) }, (_, i) =>
		unique.slice(i * 200, i * 200 + 200),
	);
	return (await Promise.all(chunks.map((chunk) => searchOptions(doctype, { ids: chunk })))).flat();
}

export const createMaster = (doctype: MasterDoctype, body: Record<string, unknown>) =>
	apiRequest<MasterRow>(path(doctype), { auth: true, body });

export const updateMaster = (doctype: MasterDoctype, id: string, body: Record<string, unknown>) =>
	apiRequest<MasterRow>(path(doctype, id), { auth: true, method: "PUT", body });

export const deleteMaster = (doctype: MasterDoctype, id: string) =>
	apiRequest<void>(path(doctype, id), { auth: true, method: "DELETE" });
