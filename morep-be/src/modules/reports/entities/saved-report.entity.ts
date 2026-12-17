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
import type { CustomReportSettings, ReportSettings, ReportType } from "../../../shared";
import { User } from "../../users/entities/user.entity";

// A saved report (Frappe's Report of type Report Builder or Custom Report).
@Entity("saved_reports")
@Index("IDX_saved_reports_company_name", ["companyId", "name"], { unique: true })
export class SavedReport {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column()
	name!: string;

	@Column({ type: "varchar" })
	reportType!: ReportType;

	@Column({ type: "varchar", nullable: true })
	referenceDoctype!: string | null;

	@Column({ type: "varchar", nullable: true })
	referenceReport!: string | null;

	@Column({ type: "jsonb" })
	settings!: ReportSettings | CustomReportSettings;

	// Empty: everyone who may read the source.
	@Column({ type: "uuid", array: true, default: () => "'{}'" })
	roleIds!: string[];

	@Column({ type: "uuid", nullable: true })
	createdById!: string | null;

	@ManyToOne(() => User, { onDelete: "SET NULL" })
	@JoinColumn({ name: "createdById" })
	createdBy?: User;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;

	@UpdateDateColumn({ type: "timestamptz" })
	updatedAt!: Date;
}
