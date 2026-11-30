import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

@Entity("refresh_tokens")
export class RefreshToken {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Index("IDX_refresh_tokens_companyId")
	@Column({ type: "uuid" })
	companyId!: string;

	@Column({ type: "uuid" })
	userId!: string;

	@Index("IDX_refresh_tokens_tokenHash", { unique: true })
	@Column()
	tokenHash!: string;

	@Column({ type: "timestamptz" })
	expiresAt!: Date;

	@Column({ type: "timestamptz", nullable: true })
	revokedAt!: Date | null;
}
