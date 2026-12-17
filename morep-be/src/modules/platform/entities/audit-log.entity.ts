import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

// Append-only. A database trigger rejects UPDATE and DELETE (see migrations).
@Entity("audit_logs")
@Index("IDX_audit_logs_companyId", ["companyId"])
@Index("IDX_audit_logs_entity", ["entityType", "entityId"])
export class AuditLog {
	@PrimaryGeneratedColumn("increment", { type: "bigint" })
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	// The user who did it. Null for system actions.
	@Column({ type: "uuid", nullable: true })
	actorId!: string | null;

	@Column()
	action!: string;

	@Column()
	entityType!: string;

	@Column()
	entityId!: string;

	@Column({ type: "jsonb", nullable: true })
	changes!: Record<string, unknown> | null;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
