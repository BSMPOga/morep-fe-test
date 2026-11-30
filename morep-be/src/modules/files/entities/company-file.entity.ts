import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

// A file stored in Cloudinary. The public id is prefixed with the company, so one company's files never share a
// folder with another's. Optionally attached to one document.
@Entity("files")
@Index("IDX_files_companyId", ["companyId"])
@Index("IDX_files_company_publicId", ["companyId", "publicId"], { unique: true })
@Index("IDX_files_company_document", ["companyId", "doctype", "docName"])
export class CompanyFile {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column()
	publicId!: string;

	@Column()
	resourceType!: string;

	@Column({ type: "integer" })
	version!: number;

	@Column()
	filename!: string;

	@Column()
	mimeType!: string;

	@Column({ type: "integer" })
	size!: number;

	@Column({ type: "varchar", nullable: true })
	doctype!: string | null;

	@Column({ type: "varchar", nullable: true })
	docName!: string | null;

	@Column({ type: "uuid", nullable: true })
	uploadedBy!: string | null;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
