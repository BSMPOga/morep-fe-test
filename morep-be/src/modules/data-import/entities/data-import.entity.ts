import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
} from "typeorm";
import type { DataImportResult, ImportLogRow, ImportType } from "../../../shared";
import { User } from "../../users/entities/user.entity";

// One import of a CSV file and its log (Frappe's Data Import with its Data Import Log rows).
@Entity("data_imports")
@Index("IDX_data_imports_company_created", ["companyId", "createdAt"])
export class DataImport {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column()
	doctype!: string;

	@Column({ type: "varchar" })
	importType!: ImportType;

	@Column({ default: false })
	submitAfterImport!: boolean;

	@Column()
	fileName!: string;

	@Column({ type: "varchar" })
	status!: DataImportResult["status"];

	@Column({ type: "int" })
	total!: number;

	@Column({ type: "int" })
	imported!: number;

	@Column({ type: "jsonb" })
	log!: ImportLogRow[];

	@Column({ type: "uuid" })
	createdById!: string;

	@ManyToOne(() => User, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "createdById" })
	createdBy?: User;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
