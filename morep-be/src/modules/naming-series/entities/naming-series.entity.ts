import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

@Entity("naming_series")
@Index("IDX_naming_series_companyId_key", ["companyId", "key"], { unique: true })
export class NamingSeries {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	// Series key, e.g. "JE-2026". The counter is per company and per key.
	@Column()
	key!: string;

	@Column({ type: "integer", default: 0 })
	currentValue!: number;
}
