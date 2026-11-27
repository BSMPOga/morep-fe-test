import type { MasterDoctype } from "../../shared";
import { apiRequest } from "../../api/client";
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

// Link options are cached per doctype for the session, and dropped when that doctype changes.
const optionCache = new Map<LinkDoctype, Promise<MasterOption[]>>();

// Links that are not masters have options of their own.
const OPTION_PATHS: Partial<Record<LinkDoctype, string>> = {
	Asset: "/assets/options",
	User: "/users/options",
	Role: "/roles/options",
	"Purchase Invoice": "/documents/Purchase%20Invoice?limit=2500",
	"Purchase Receipt": "/documents/Purchase%20Receipt?limit=2500",
	BOM: "/documents/BOM?limit=2500",
	"Work Order": "/documents/Work%20Order?limit=2500",
	"Sales Invoice": "/documents/Sales%20Invoice?limit=2500",
	"Journal Entry": "/documents/Journal%20Entry?limit=2500",
	"Payment Entry": "/documents/Payment%20Entry?limit=2500",
	"Delivery Note": "/documents/Delivery%20Note?limit=2500",
	"Stock Entry": "/documents/Stock%20Entry?limit=2500",
	"Subcontracting Order": "/documents/Subcontracting%20Order?limit=2500",
};
// Documents change state (submitted, sold, paid), so their options are always read fresh.
const FRESH = new Set<LinkDoctype>([
	"Asset",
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

export const listMasters = (doctype: MasterDoctype) => apiRequest<MasterRow[]>(path(doctype), { auth: true });
export const getMaster = (doctype: MasterDoctype, id: string) =>
	apiRequest<MasterRow>(path(doctype, id), { auth: true });

export function masterOptions(doctype: LinkDoctype): Promise<MasterOption[]> {
	let cached = optionCache.get(doctype);
	if (!cached) {
		const url = OPTION_PATHS[doctype] ?? `${path(doctype as MasterDoctype)}/options`;
		cached = apiRequest<(MasterOption & { docstatus?: number })[]>(url, { auth: true }).then((rows) =>
			rows.map(asOption),
		);
		cached.catch(() => optionCache.delete(doctype));
		if (!FRESH.has(doctype)) optionCache.set(doctype, cached);
	}
	return cached;
}

export async function createMaster(doctype: MasterDoctype, body: Record<string, unknown>) {
	optionCache.delete(doctype);
	return apiRequest<MasterRow>(path(doctype), { auth: true, body });
}

// A rename changes the name every link shows, so all cached options are dropped.
export async function updateMaster(doctype: MasterDoctype, id: string, body: Record<string, unknown>) {
	optionCache.clear();
	return apiRequest<MasterRow>(path(doctype, id), { auth: true, method: "PUT", body });
}

export async function deleteMaster(doctype: MasterDoctype, id: string) {
	optionCache.delete(doctype);
	await apiRequest<void>(path(doctype, id), { auth: true, method: "DELETE" });
}

export const clearMasterOptions = () => optionCache.clear();
