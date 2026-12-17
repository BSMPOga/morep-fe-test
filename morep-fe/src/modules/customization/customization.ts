import { defineComponent, h, markRaw, type PropType } from "vue";
import { apiRequest } from "../../api/client";
import {
	customSlug,
	type CustomDocTypeSummary,
	type CustomFieldDef,
	type CustomizationMeta,
	type FieldType as CustomFieldType,
	type FormCustomization,
	type PropertySetterDef,
} from "../../shared";
import type { DoctypeDefinition } from "../documents/doctypes";
import type { Field, FieldType, LinkDoctype } from "../masters/definitions";
import CustomFields from "../../pages/customization/CustomFields.vue";

// Custom fields, Customize Form and custom DocTypes on the desk (docs/modules/customization.md in the API).

export const getMeta = (doctype: string) =>
	apiRequest<CustomizationMeta>(`/customization/meta/${encodeURIComponent(doctype)}`, { auth: true });

export const listCustomDoctypes = () =>
	apiRequest<CustomDocTypeSummary[]>("/customization/doctypes", { auth: true });

export const listCustomizable = () => apiRequest<string[]>("/customization/customizable", { auth: true });

export const saveForm = (doctype: string, body: FormCustomization) =>
	apiRequest<CustomizationMeta>(`/customization/forms/${encodeURIComponent(doctype)}`, {
		auth: true,
		method: "PUT",
		body,
	});

const TYPES: Record<CustomFieldType, FieldType> = {
	Data: "data",
	Text: "text",
	Int: "int",
	Float: "decimal",
	Currency: "decimal",
	Check: "check",
	Date: "date",
	Datetime: "datetime",
	Select: "select",
	Link: "link",
	Table: "table",
};

// Custom field definitions as form fields. `children`: the fields of the child DocTypes Table fields use.
export function toFields(defs: CustomFieldDef[], children: Record<string, CustomFieldDef[]> = {}): Field[] {
	return defs
		.filter((def) => !def.hidden)
		.map((def) => ({
			key: def.fieldname,
			label: def.label,
			type: TYPES[def.fieldtype],
			required: def.reqd,
			readOnly: def.readOnly,
			...(def.fieldtype === "Select"
				? {
						options: (def.options ?? "")
							.split("\n")
							.map((option) => option.trim())
							.filter(Boolean),
					}
				: {}),
			...(def.fieldtype === "Link" ? { link: (def.options ?? undefined) as LinkDoctype | undefined } : {}),
			...(def.fieldtype === "Table" ? { columns: toFields(children[def.options ?? ""] ?? []) } : {}),
			...(def.default !== null && def.fieldtype !== "Table"
				? { default: def.fieldtype === "Check" ? def.default === "1" : def.default }
				: {}),
		}));
}

// A standard field as Customize Form changed it: label, mandatory and default.
export function withProperties(field: Field, properties: PropertySetterDef[]): Field {
	const own = properties.filter((row) => row.fieldname === field.key);
	const value = (property: PropertySetterDef["property"]) =>
		own.find((row) => row.property === property)?.value;
	return {
		...field,
		label: value("label") ?? field.label,
		required: value("reqd") === "1" || field.required,
		default: value("default") ?? field.default,
	};
}

export const isHidden = (field: Field, properties: PropertySetterDef[]) =>
	properties.some((row) => row.fieldname === field.key && row.property === "hidden" && row.value === "1");

// A custom DocType as a document doctype of the desk: the generic form of its fields, its in-list-view fields as
// list columns (read from the payload).
export function customDefinition(meta: CustomizationMeta): DoctypeDefinition | null {
	const doctype = meta.doctype;
	if (!doctype || doctype.isChildTable) return null;
	const fields = toFields(meta.fields, meta.children);
	const form = markRaw(
		defineComponent({
			props: {
				modelValue: { type: Object as PropType<Record<string, unknown>>, default: () => ({}) },
				disabled: Boolean,
			},
			emits: ["update:modelValue"],
			setup(props, { emit }) {
				return () =>
					h(CustomFields, {
						fields,
						modelValue: props.modelValue,
						disabled: props.disabled,
						"onUpdate:modelValue": (value: Record<string, unknown>) => emit("update:modelValue", value),
					});
			},
		}),
	);
	return {
		doctype: doctype.name,
		label: doctype.name,
		module: doctype.module,
		path: `/desk/custom/${customSlug(doctype.name)}`,
		icon: "lucide-file-text",
		description: doctype.description ?? `${doctype.name} records.`,
		form,
		submit: doctype.isSubmittable,
		listColumns: meta.fields
			.filter((def) => def.inListView && def.fieldtype !== "Table")
			.map((def) => ({ key: `payload.${def.fieldname}`, label: def.label })),
		fields,
	};
}
