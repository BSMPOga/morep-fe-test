import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import type { FieldType, FormProperty, Resource } from "../../../shared";
import { Child, Master } from "../../setup/entities/masters.entity";

const text = { type: "text", nullable: true } as const;

// A field added to a standard doctype; its values live in the doctype's `custom` column. Named {doctype}-{fieldname}.
@Entity("custom_fields")
@Index("IDX_custom_fields_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_custom_fields_company_doctype_fieldname", ["companyId", "doctype", "fieldname"], { unique: true })
export class CustomField extends Master {
	@Column()
	doctype!: string;

	@Column()
	fieldname!: string;

	@Column()
	label!: string;

	@Column({ type: "varchar" })
	fieldtype!: FieldType;

	@Column(text)
	options!: string | null;

	@Column({ default: false })
	reqd!: boolean;

	@Column(text)
	default!: string | null;

	@Column({ default: false })
	hidden!: boolean;

	@Column({ default: false })
	readOnly!: boolean;

	@Column({ default: false })
	inListView!: boolean;

	@Column(text)
	description!: string | null;

	// The standard field it comes after on master forms.
	@Column(text)
	insertAfter!: string | null;

	@Column({ type: "int", default: 0 })
	idx!: number;
}

// A DocType made by the company. Its records are documents (body in `payload`); named by its DocType name.
@Entity("custom_doctypes")
@Index("IDX_custom_doctypes_company_name", ["companyId", "name"], { unique: true })
export class CustomDocType extends Master {
	// The resource whose rights apply to its records.
	@Column({ type: "varchar" })
	module!: Resource;

	@Column({ default: false })
	isSubmittable!: boolean;

	// Rows of a parent's Table field only; no records of its own.
	@Column({ default: false })
	isChildTable!: boolean;

	@Column({ type: "varchar", nullable: true })
	namingSeries!: string | null;

	@Column(text)
	description!: string | null;
}

@Entity("custom_doctype_fields")
@Index("IDX_custom_doctype_fields_company_parent", ["companyId", "parentId"])
export class CustomDocTypeField extends Child {
	@ManyToOne(() => CustomDocType, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: CustomDocType;

	@Column()
	fieldname!: string;

	@Column()
	label!: string;

	@Column({ type: "varchar" })
	fieldtype!: FieldType;

	@Column(text)
	options!: string | null;

	@Column({ default: false })
	reqd!: boolean;

	@Column(text)
	default!: string | null;

	@Column({ default: false })
	hidden!: boolean;

	@Column({ default: false })
	readOnly!: boolean;

	@Column({ default: false })
	inListView!: boolean;

	@Column(text)
	description!: string | null;
}

// A changed property of a standard field (Customize Form): label, hidden, reqd or default.
@Entity("property_setters")
@Index(
	"IDX_property_setters_company_doctype_field_property",
	["companyId", "doctype", "fieldname", "property"],
	{
		unique: true,
	},
)
export class PropertySetter {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column()
	doctype!: string;

	@Column()
	fieldname!: string;

	@Column({ type: "varchar" })
	property!: FormProperty;

	@Column({ type: "text" })
	value!: string;
}
