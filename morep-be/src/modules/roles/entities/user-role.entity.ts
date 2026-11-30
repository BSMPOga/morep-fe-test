import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

@Entity("user_roles")
@Index("IDX_user_roles_companyId_userId", ["companyId", "userId"])
@Index("IDX_user_roles_unique", ["userId", "roleId"], { unique: true })
export class UserRole {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column({ type: "uuid" })
	userId!: string;

	@Column({ type: "uuid" })
	roleId!: string;
}
