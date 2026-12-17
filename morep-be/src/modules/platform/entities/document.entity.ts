import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";

// docstatus: 0 = draft, 1 = submitted, 2 = cancelled. Only the lifecycle service changes it.
@Entity("documents")
@Index("IDX_documents_company_doctype_name", ["companyId", "doctype", "name"], { unique: true })
// The list pages in this order.
@Index("IDX_documents_company_doctype_created", ["companyId", "doctype", "createdAt", "id"])
export class Document {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column()
	doctype!: string;

	@Column()
	name!: string;

	@Column({ type: "smallint", default: 0 })
	docstatus!: number;

	// The name of the cancelled document this one amends. Null for originals.
	@Column({ type: "varchar", nullable: true })
	amendedFrom!: string | null;

	// The draft body, validated by the doctype's schema. Copied to an amendment. Posted to the ledgers on submit.
	@Column({ type: "jsonb", nullable: true })
	payload!: Record<string, unknown> | null;

	// Who made it (self-approval in workflows). Null for documents the system made without a user.
	@Column({ type: "uuid", nullable: true })
	createdById!: string | null;

	@ManyToOne(() => User, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "createdById" })
	createdBy?: User;

	// Its state in the doctype's active workflow. Null, or a state that workflow does not have, means the first state
	// of its docstatus (see WorkflowService.stateOf).
	@Column({ type: "uuid", nullable: true })
	workflowStateId!: string | null;

	// Named, not imported: the workflow entities import this one.
	@ManyToOne("WorkflowState", { onDelete: "RESTRICT" })
	@JoinColumn({ name: "workflowStateId" })
	workflowState?: unknown;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;

	@UpdateDateColumn({ type: "timestamptz" })
	updatedAt!: Date;
}
