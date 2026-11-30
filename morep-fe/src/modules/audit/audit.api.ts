import { apiRequest } from "../../api/client";

export interface AuditRow {
	id: string;
	action: string;
	actorId: string | null;
	// The acting user's name, or their email until they have one.
	actorName: string | null;
	changes: Record<string, unknown> | null;
	createdAt: string;
}

export const listAudit = (entityType: string, entityId: string) =>
	apiRequest<AuditRow[]>(
		`/audit?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`,
		{ auth: true },
	);
