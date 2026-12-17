import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { Master } from "../../setup/entities/masters.entity";
import { User } from "../../users/entities/user.entity";

// A record of a master doctype a user may work with (docs/modules/user-permissions.md). Named by its id.
@Entity("user_permissions")
@Index("IDX_user_permissions_company_user", ["companyId", "userId"])
export class UserPermission extends Master {
	@Column({ type: "uuid" })
	userId!: string;

	@ManyToOne(() => User, { onDelete: "CASCADE" })
	@JoinColumn({ name: "userId" })
	user?: User;

	// A master doctype.
	@Column()
	allow!: string;

	// The id of the allowed record of `allow`.
	@Column({ type: "uuid" })
	forValue!: string;

	// Only when checking this doctype; null for every doctype.
	@Column({ type: "varchar", nullable: true })
	applicableFor!: string | null;

	@Column({ default: false })
	isDefault!: boolean;

	// A tree group allows only itself, not its descendants.
	@Column({ default: false })
	hideDescendants!: boolean;
}
