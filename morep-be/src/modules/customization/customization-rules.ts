import { EntityManager, In, Not } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import {
	customSlug,
	documentPayloadSchemas,
	fieldnameOf,
	MASTER_DOCTYPES,
	type MasterDoctype,
} from "../../shared";
import { Document } from "../platform/entities/document.entity";
import type { MasterRule } from "../setup/master-rules";
import { CustomDocType, CustomDocTypeField, CustomField } from "./entities/customization.entity";

// Bodies differ per doctype.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const invalid = (message: string) => new BusinessRuleException(message);
const isMaster = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;

// The doctypes custom fields can be added to: every master and document doctype outside access and customization.
export const CUSTOMIZABLE: readonly string[] = [
	...Object.entries(MASTER_DOCTYPES)
		.filter(([, meta]) => meta.resource !== "core")
		.map(([doctype]) => doctype),
	...Object.keys(documentPayloadSchemas),
];
export const isCustomizable = (doctype: string) => CUSTOMIZABLE.includes(doctype);
// Every doctype the app defines; a custom DocType may not take one of these names.
export const isStandardDoctype = (doctype: string) => isMaster(doctype) || doctype in documentPayloadSchemas;

// territoryId -> Territory, creditLimit -> Credit Limit.
export const labelOf = (fieldname: string) =>
	fieldname
		.replace(/Id$/, "")
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/^./, (first) => first.toUpperCase());

// A field's fieldname (derived from the label when empty) and its type's options (Frappe's DocField checks).
async function checkField(
	m: EntityManager,
	companyId: string,
	field: Row,
	tableAllowed: boolean,
	self?: string,
) {
	field.fieldname ||= fieldnameOf(field.label);
	if (!/^[a-z][a-z0-9_]*$/.test(field.fieldname)) {
		throw invalid(
			`Fieldname ${field.fieldname || field.label} is not valid: use lower case letters, digits and underscores, starting with a letter`,
		);
	}
	const label = `${field.label}: `;
	if (field.fieldtype === "Select" && !(field.options ?? "").trim()) {
		throw invalid(`${label}a Select field needs options, one per line`);
	}
	if (field.fieldtype === "Link") {
		const target = field.options ?? "";
		const custom = isMaster(target)
			? null
			: await m.findOneBy(CustomDocType, { companyId, name: target, isChildTable: false });
		if (!isMaster(target) && !custom)
			throw invalid(`${label}${target || "Options"} is not a DocType to link to`);
	}
	if (field.fieldtype === "Table") {
		if (!tableAllowed)
			throw invalid(`${label}a Table field can only be added to a custom DocType that is not a child table`);
		const target = field.options ?? "";
		if (
			target === self ||
			!(await m.existsBy(CustomDocType, { companyId, name: target, isChildTable: true }))
		) {
			throw invalid(`${label}${target || "Options"} is not a custom child table`);
		}
	} else if (field.fieldtype !== "Select" && field.fieldtype !== "Link") field.options = null;
}

// Refuses a delete while documents or other fields use the DocType.
async function assertUnused(m: EntityManager, row: Row) {
	const companyId = row.companyId as string;
	if (await m.existsBy(Document, { companyId, doctype: row.name })) {
		throw invalid(`Cannot delete Custom DocType ${row.name}: it has records`);
	}
	const field = await m.findOne(CustomDocTypeField, {
		where: { companyId, options: row.name, fieldtype: In(["Link", "Table"]) },
		relations: { parent: true },
	});
	const custom = await m.findOneBy(CustomField, { companyId, options: row.name, fieldtype: "Link" });
	const user = field?.parent?.name ?? custom?.doctype;
	if (user) throw invalid(`Cannot delete Custom DocType ${row.name}: it is linked with ${user}`);
}

export const customizationRules: Record<"Custom Field" | "Custom DocType", MasterRule> = {
	"Custom Field": {
		entity: CustomField,
		name: (input) => `${input.doctype}-${input.fieldname}`,
		fixed: ["doctype", "fieldname"],
		async validate({ m, company, existing }, input) {
			if (!isCustomizable(input.doctype)) throw invalid(`${input.doctype} cannot be customized`);
			await checkField(m, company.id, input, false);
			const duplicate = await m.existsBy(CustomField, {
				companyId: company.id,
				doctype: input.doctype,
				fieldname: input.fieldname,
				...(existing ? { id: Not(existing.id) } : {}),
			});
			if (duplicate) throw invalid(`Custom Field ${input.fieldname} already exists in ${input.doctype}`);
		},
	},
	"Custom DocType": {
		entity: CustomDocType,
		name: (input) => input.docTypeName,
		nameField: "docTypeName",
		children: { fields: { entity: CustomDocTypeField } },
		async validate({ m, company, existing }, input) {
			const name = input.docTypeName as string;
			if (existing && existing.name !== name) throw invalid("A Custom DocType cannot be renamed");
			if (isStandardDoctype(name)) throw invalid(`${name} is a standard DocType`);
			const others = await m.findBy(CustomDocType, {
				companyId: company.id,
				...(existing ? { id: Not(existing.id) } : {}),
			});
			const clash = others.find((other) => customSlug(other.name) === customSlug(name));
			if (clash) throw invalid(`${name} clashes with Custom DocType ${clash.name}`);
			if (input.isChildTable) {
				if (input.isSubmittable) throw invalid("A child table cannot be submittable");
				input.namingSeries = null;
			} else if (!/^[A-Z][A-Z0-9-]*$/.test(input.namingSeries ?? "")) {
				throw invalid("Naming Series: use capital letters, digits and dashes, such as BOOK");
			}
			const seen = new Set<string>();
			for (const field of input.fields as Row[]) {
				await checkField(m, company.id, field, !input.isChildTable, name);
				if (seen.has(field.fieldname)) throw invalid(`Fieldname ${field.fieldname} appears more than once`);
				seen.add(field.fieldname);
			}
		},
		beforeDelete: assertUnused,
	},
};
