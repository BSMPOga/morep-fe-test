import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

// One row per granted action: role "Sales User" can "read" resource "selling".
@Entity("role_permissions")
@Index("IDX_role_permissions_companyId", ["companyId"])
@Index("IDX_role_permissions_unique", ["roleId", "resource", "action"], { unique: true })
export class RolePermission {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column({ type: "uuid" })
	roleId!: string;

	@Column()
	resource!: string;

	@Column()
	action!: string;
}
