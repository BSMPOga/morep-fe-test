import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

// System roles (System Manager) cannot be edited or deleted.
@Entity("roles")
@Index("IDX_roles_company_name", ["companyId", "name"], { unique: true })
export class Role {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Index("IDX_roles_companyId")
	@Column({ type: "uuid" })
	companyId!: string;

	@Column()
	name!: string;

	@Column({ default: false })
	isSystem!: boolean;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
