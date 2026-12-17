import { Injectable } from "@nestjs/common";
import { EntityManager, DataSource, In } from "typeorm";
import { displayName, User } from "../users/entities/user.entity";
import { AuditLog } from "./entities/audit-log.entity";

export interface AuditEntry {
	companyId: string;
	actorId?: string | null;
	action: string;
	entityType: string;
	entityId: string;
	changes?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
	constructor(private readonly dataSource: DataSource) {}

	// Writes inside the caller's transaction, so an audit row exists only if the change it describes committed.
	async record(manager: EntityManager, entry: AuditEntry): Promise<void> {
		await manager.save(
			AuditLog,
			manager.create(AuditLog, {
				companyId: entry.companyId,
				actorId: entry.actorId ?? null,
				action: entry.action,
				entityType: entry.entityType,
				entityId: entry.entityId,
				changes: entry.changes ?? null,
			}),
		);
	}

	// Each entry with the acting user's name (their email until they have one), for the history panel.
	async listFor(companyId: string, entityType: string, entityId: string) {
		const rows = await this.dataSource.getRepository(AuditLog).find({
			where: { companyId, entityType, entityId },
			order: { id: "ASC" },
		});
		const actorIds = [...new Set(rows.map((row) => row.actorId).filter((id): id is string => Boolean(id)))];
		const users = actorIds.length
			? await this.dataSource.getRepository(User).findBy({ id: In(actorIds) })
			: [];
		const names = new Map(users.map((user) => [user.id, displayName(user)]));
		return rows.map((row) => ({ ...row, actorName: row.actorId ? (names.get(row.actorId) ?? null) : null }));
	}
}
