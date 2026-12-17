import { apiRequest, listParams } from "../../api/client";
import type { DocumentPageQuery } from "../../shared";

export interface DocumentRow {
	id: string;
	doctype: string;
	name: string;
	docstatus: number;
	amendedFrom: string | null;
	payload: Record<string, unknown> | null;
	createdAt: string;
	// From doctypes with a status of their own (buying): list rows and form payloads carry these.
	status?: string;
	supplier?: string | null;
	date?: string | null;
	grandTotal?: string | null;
	currency?: string | null;
	// Under an active workflow: the state the document is in.
	workflowState?: { name: string; style: string | null };
}

// What the user may do to a document under its workflow (GET /documents/:doctype/:name/workflow).
export interface WorkflowInfo {
	state: { id: string; name: string; style: string | null; docStatus: number; message: string | null } | null;
	actions?: { action: string; nextState: string }[];
	canEdit?: boolean;
	submitByWorkflow?: boolean;
	cancelByWorkflow?: boolean;
}

const path = (doctype: string, name?: string) =>
	`/documents/${encodeURIComponent(doctype)}${name ? `/${encodeURIComponent(name)}` : ""}`;

export const createDocument = (doctype: string) =>
	apiRequest<DocumentRow>(path(doctype), { auth: true, method: "POST" });

export const getDocument = (doctype: string, name: string) =>
	apiRequest<DocumentRow>(path(doctype, name), { auth: true });

export const saveDraft = (doctype: string, name: string, payload: Record<string, unknown>) =>
	apiRequest<DocumentRow>(path(doctype, name), { auth: true, method: "PUT", body: payload });

export const submitDocument = (doctype: string, name: string) =>
	apiRequest<DocumentRow>(`${path(doctype, name)}/submit`, { auth: true, method: "POST" });

export const cancelDocument = (doctype: string, name: string) =>
	apiRequest<DocumentRow>(`${path(doctype, name)}/cancel`, { auth: true, method: "POST" });

export const amendDocument = (doctype: string, name: string) =>
	apiRequest<DocumentRow>(`${path(doctype, name)}/amend`, { auth: true, method: "POST" });

// One page of the list screen, filtered and sorted by the server, with the count of every match.
export const pageDocuments = (doctype: string, query: Partial<DocumentPageQuery>) =>
	apiRequest<{ rows: DocumentRow[]; total: number }>(`${path(doctype)}/page?${listParams(query)}`, {
		auth: true,
	});

// A document action beyond the lifecycle: hold, resume, close, reopen; an asset's depreciate, scrap (with a date) and
// restore.
export const documentAction = (
	doctype: string,
	name: string,
	action: string,
	body?: Record<string, unknown>,
) => apiRequest<DocumentRow>(`${path(doctype, name)}/${action}`, { auth: true, method: "POST", body });

export const getWorkflow = (doctype: string, name: string) =>
	apiRequest<WorkflowInfo>(`${path(doctype, name)}/workflow`, { auth: true });

// Takes a workflow action (Request Approval, Approve, ...): the document as it is now.
export const applyWorkflow = (doctype: string, name: string, action: string) =>
	apiRequest<DocumentRow>(`${path(doctype, name)}/workflow`, {
		auth: true,
		method: "POST",
		body: { action },
	});

// A new draft made from a submitted document (an invoice from an order, a debit note from an invoice, ...).
export const makeFrom = (target: string, source: string, name: string, body: Record<string, unknown> = {}) =>
	apiRequest<DocumentRow>(`${path(target)}/from/${encodeURIComponent(source)}/${encodeURIComponent(name)}`, {
		auth: true,
		method: "POST",
		body,
	});

export interface ItemDetails {
	itemId: string;
	itemName: string;
	isStockItem: boolean;
	stockUomId: string;
	uomId: string;
	conversionFactor: string | null;
	priceListRate: string | null;
	itemTaxTemplateId: string | null;
	warehouseId: string | null;
}

// What a buying form fills in when an item is picked.
export function itemDetails(itemId: string, uomId?: string | null, priceListId?: string | null) {
	const query = new URLSearchParams({ itemId });
	if (uomId) query.set("uomId", uomId);
	if (priceListId) query.set("priceListId", priceListId);
	return apiRequest<ItemDetails>(`/buying/item-details?${query}`, { auth: true });
}
