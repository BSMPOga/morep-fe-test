import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

@Entity("users")
export class User {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Index("IDX_users_companyId")
	@Column({ type: "uuid" })
	companyId!: string;

	// Required for new users; users created before names existed have none until edited.
	@Column({ type: "varchar", nullable: true })
	firstName!: string | null;

	@Column({ type: "varchar", nullable: true })
	lastName!: string | null;

	@Index("IDX_users_email", { unique: true })
	@Column()
	email!: string;

	@Column()
	passwordHash!: string;

	@Column({ type: "timestamptz", nullable: true })
	emailVerifiedAt!: Date | null;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}

// What history and lists show for a user: their name, or their email until they have one.
export const displayName = (user: Pick<User, "firstName" | "lastName" | "email">) =>
	[user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;
