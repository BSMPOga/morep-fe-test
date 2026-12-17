import { z } from "zod";
import { RESOURCES, type Resource } from "./permissions";

// Custom fields, form customization and custom DocTypes (docs/modules/customization.md). The API and the web app
// share these; keep both copies the same.

export const FIELD_TYPES = [
	"Data",
	"Text",
	"Int",
	"Float",
	"Currency",
	"Check",
	"Date",
	"Datetime",
	"Select",
	"Link",
	"Table",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

// The properties Customize Form can change on a standard field.
export const FORM_PROPERTIES = ["label", "hidden", "reqd", "default"] as const;
export type FormProperty = (typeof FORM_PROPERTIES)[number];

const optionalText = z
	.string()
	.trim()
	.nullish()
	.transform((value) => value || null);

// "Shelf Number" -> "shelf_number" (Frappe's scrub).
export const fieldnameOf = (label: string) =>
	label
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "");

// "Library Book" -> "library-book": a custom DocType's URL.
export const customSlug = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "-");

const field = {
	label: z.string().trim().min(1).max(140),
	// Derived from the label when left empty.
	fieldname: z
		.string()
		.trim()
		.max(64)
		.nullish()
		.transform((value) => value ?? ""),
	fieldtype: z.enum(FIELD_TYPES),
	// Select: one option per line. Link: the doctype. Table: the child DocType.
	options: optionalText,
	reqd: z.boolean().default(false),
	default: optionalText,
	hidden: z.boolean().default(false),
	readOnly: z.boolean().default(false),
	inListView: z.boolean().default(false),
	description: optionalText,
};
export const customDocTypeFieldSchema = z.object(field);

export const customFieldSchema = z.object({
	doctype: z.string().trim().min(1).max(140),
	insertAfter: optionalText,
	idx: z.number().int().default(0),
	...field,
});
export type CustomFieldInput = z.infer<typeof customFieldSchema>;

export const customDocTypeSchema = z.object({
	docTypeName: z
		.string()
		.trim()
		.min(1)
		.max(61)
		.regex(/^[A-Za-z][A-Za-z0-9 ]*$/, "Only letters, digits and spaces, starting with a letter")
		.transform((name) => name.replace(/\s+/g, " ")),
	module: z.enum(RESOURCES),
	isSubmittable: z.boolean().default(false),
	isChildTable: z.boolean().default(false),
	namingSeries: optionalText,
	description: optionalText,
	fields: z.array(customDocTypeFieldSchema).min(1, "Add at least one field"),
});
export type CustomDocTypeInput = z.infer<typeof customDocTypeSchema>;

export const formCustomizationSchema = z.object({
	fields: z.array(
		z.object({
			fieldname: z.string().trim().min(1),
			label: optionalText,
			hidden: z.boolean().optional(),
			reqd: z.boolean().optional(),
			default: optionalText,
		}),
	),
});
export type FormCustomization = z.infer<typeof formCustomizationSchema>;

// A field as forms render it: a custom field, or a custom DocType's field.
export interface CustomFieldDef {
	fieldname: string;
	label: string;
	fieldtype: FieldType;
	options: string | null;
	reqd: boolean;
	default: string | null;
	hidden: boolean;
	readOnly: boolean;
	inListView: boolean;
	description: string | null;
	insertAfter?: string | null;
}

export interface PropertySetterDef {
	fieldname: string;
	property: FormProperty;
	value: string;
}

export interface CustomDocTypeSummary {
	name: string;
	slug: string;
	module: Resource;
	isSubmittable: boolean;
	isChildTable: boolean;
}

// GET /customization/meta/:doctype. `children`: the fields of the custom child DocTypes its Table fields use.
export interface CustomizationMeta {
	fields: CustomFieldDef[];
	properties: PropertySetterDef[];
	doctype: (CustomDocTypeSummary & { namingSeries: string | null; description: string | null }) | null;
	children: Record<string, CustomFieldDef[]>;
}
