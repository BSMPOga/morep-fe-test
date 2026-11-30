import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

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

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;

	@UpdateDateColumn({ type: "timestamptz" })
	updatedAt!: Date;
}
