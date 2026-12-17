import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager, EntityTarget, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import {
	customSlug,
	MASTER_DOCTYPES,
	type CustomDocTypeSummary,
	type CustomFieldDef,
	type CustomizationMeta,
	type FormCustomization,
	type MasterDoctype,
	type PropertySetterDef,
} from "../../shared";
import type { DoctypeSpec } from "../documents/document-handlers.service";
import type { DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { MASTER_RULES } from "../setup/master-rules";
import { isCustomizable, isStandardDoctype, labelOf } from "./customization-rules";
import {
	CustomDocType,
	CustomDocTypeField,
	CustomField,
	PropertySetter,
} from "./entities/customization.entity";

// Bodies differ per doctype.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const isMaster = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;
const isObject = (value: unknown): value is Row =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const empty = (value: unknown) =>
	value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEF_COLUMNS = [
	"fieldname",
	"label",
	"fieldtype",
	"options",
	"reqd",
	"default",
	"hidden",
	"readOnly",
	"inListView",
	"description",
] as const;
const toDef = (row: Row): CustomFieldDef =>
	Object.fromEntries(DEF_COLUMNS.map((key) => [key, row[key]])) as unknown as CustomFieldDef;

interface Context {
	doctype: string;
	mandatory: boolean;
	row?: number;
}

// Custom field values and custom DocType records (docs/modules/customization.md): definitions, the values a body may
// hold, and the document spec of a custom DocType.
@Injectable()
export class CustomizationService {
	constructor(private readonly dataSource: DataSource) {}

	// The fields of a doctype: a standard doctype's custom fields, or a custom DocType's own fields.
	async fields(m: EntityManager, companyId: string, doctype: string): Promise<CustomFieldDef[]> {
		if (isStandardDoctype(doctype)) {
			const rows = await m.find(CustomField, {
				where: { companyId, doctype },
				order: { idx: "ASC", createdAt: "ASC" },
			});
			return rows.map((row) => ({ ...toDef(row), insertAfter: row.insertAfter }));
		}
		const def = await m.findOneBy(CustomDocType, { companyId, name: doctype });
		if (!def) return [];
		const rows = await m.find(CustomDocTypeField, {
			where: { companyId, parentId: def.id },
			order: { idx: "ASC" },
		});
		return rows.map(toDef);
	}

	async meta(companyId: string, doctype: string): Promise<CustomizationMeta> {
		const m = this.dataSource.manager;
		const def = isStandardDoctype(doctype)
			? null
			: await m.findOneBy(CustomDocType, { companyId, name: doctype });
		const fields = await this.fields(m, companyId, doctype);
		const tables = [
			...new Set(fields.filter((f) => f.fieldtype === "Table" && f.options).map((f) => f.options!)),
		];
		const children: Record<string, CustomFieldDef[]> = {};
		for (const child of tables) children[child] = await this.fields(m, companyId, child);
		const properties: PropertySetterDef[] = (
			await m.find(PropertySetter, { where: { companyId, doctype }, order: { fieldname: "ASC" } })
		).map(({ fieldname, property, value }) => ({ fieldname, property, value }));
		return {
			fields,
			properties,
			children,
			doctype: def
				? { ...this.summary(def), namingSeries: def.namingSeries, description: def.description }
				: null,
		};
	}

	async doctypes(companyId: string): Promise<CustomDocTypeSummary[]> {
		const rows = await this.dataSource.manager.find(CustomDocType, {
			where: { companyId },
			order: { name: "ASC" },
		});
		return rows.map((row) => this.summary(row));
	}

	// Replaces a doctype's property setters with the given ones. A property equal to nothing is dropped.
	async setForm(companyId: string, doctype: string, input: FormCustomization): Promise<CustomizationMeta> {
		if (!isMaster(doctype) || !isCustomizable(doctype)) {
			throw new BusinessRuleException(`${doctype} cannot be customized`);
		}
		await this.dataSource.transaction(async (m) => {
			await m.delete(PropertySetter, { companyId, doctype });
			const rows = input.fields.flatMap((field) =>
				(
					[
						["label", field.label],
						["hidden", field.hidden ? "1" : null],
						["reqd", field.reqd ? "1" : null],
						["default", field.default],
					] as const
				)
					.filter(([, value]) => value)
					.map(([property, value]) => ({
						companyId,
						doctype,
						fieldname: field.fieldname,
						property,
						value: value as string,
					})),
			);
			if (rows.length) await m.insert(PropertySetter, rows);
		});
		return this.meta(companyId, doctype);
	}

	// Refuses a master input whose standard fields made mandatory (Customize Form) are empty.
	async assertStandardMandatory(m: EntityManager, companyId: string, doctype: string, input: Row) {
		const setters = await m.findBy(PropertySetter, { companyId, doctype, property: In(["reqd", "label"]) });
		for (const setter of setters.filter((row) => row.property === "reqd")) {
			if (!empty(input[setter.fieldname])) continue;
			const label =
				setters.find((row) => row.property === "label" && row.fieldname === setter.fieldname)?.value ??
				labelOf(setter.fieldname);
			throw new BusinessRuleException(`Value missing for ${doctype}: ${label}`);
		}
	}

	// A body's custom values, cleaned (see `clean`) and checked for mandatory fields: `custom` of a standard doctype's
	// body, the whole body of a custom DocType's record.
	async assertValid(companyId: string, doctype: string, body: Row | null) {
		const values = isStandardDoctype(doctype) ? body?.custom : body;
		return this.values(this.dataSource.manager, companyId, doctype, values);
	}

	// A doctype's custom values from `values`, cleaned, with mandatory fields checked.
	async values(m: EntityManager, companyId: string, doctype: string, values: unknown): Promise<Row> {
		const fields = await this.fields(m, companyId, doctype);
		return this.clean(m, companyId, fields, values, { doctype, mandatory: true });
	}

	// The values of `fields` in `values`: unknown keys dropped, defaults for missing keys, each value checked and
	// normalised for its type. With `mandatory`, an empty required field is refused.
	async clean(
		m: EntityManager,
		companyId: string,
		fields: CustomFieldDef[],
		values: unknown,
		ctx: Context,
	): Promise<Row> {
		const input = isObject(values) ? values : {};
		const out: Row = {};
		for (const field of fields) {
			const raw = field.fieldname in input ? input[field.fieldname] : field.default;
			const value = await this.value(m, companyId, field, raw, ctx);
			if (ctx.mandatory && field.reqd && field.fieldtype !== "Check" && empty(value)) {
				throw new BusinessRuleException(`Value missing for ${ctx.doctype}: ${field.label}${rowOf(ctx)}`);
			}
			out[field.fieldname] = value;
		}
		return out;
	}

	private async value(
		m: EntityManager,
		companyId: string,
		field: CustomFieldDef,
		raw: unknown,
		ctx: Context,
	): Promise<unknown> {
		const refuse = (message: string) => new BusinessRuleException(`${field.label}${rowOf(ctx)}: ${message}`);
		if (field.fieldtype === "Check") {
			if (raw === null || raw === undefined || raw === "") return false;
			if (typeof raw === "boolean") return raw;
			if (raw === "1" || raw === "true" || raw === 1) return true;
			if (raw === "0" || raw === "false" || raw === 0) return false;
			throw refuse("must be checked or not");
		}
		if (field.fieldtype === "Table") {
			if (empty(raw)) return [];
			if (!Array.isArray(raw)) throw refuse("must be a list of rows");
			const child = await this.fields(m, companyId, field.options ?? "");
			const rows: Row[] = [];
			for (const [index, line] of raw.entries()) {
				rows.push(
					await this.clean(m, companyId, child, line, {
						doctype: field.options ?? "",
						mandatory: ctx.mandatory,
						row: index + 1,
					}),
				);
			}
			return rows;
		}
		if (empty(raw)) return null;
		const text = typeof raw === "number" ? String(raw) : raw;
		if (typeof text !== "string") throw refuse("must be text");
		switch (field.fieldtype) {
			case "Data":
			case "Text": {
				const max = field.fieldtype === "Data" ? 140 : 5000;
				if (text.length > max) throw refuse(`must be at most ${max} characters`);
				return text;
			}
			case "Int":
				if (!/^-?\d+$/.test(text.trim())) throw refuse("must be a whole number");
				return Number(text);
			case "Float":
			case "Currency":
				if (!/^-?\d+(\.\d+)?$/.test(text.trim())) throw refuse("must be a number");
				return text.trim();
			case "Date":
				if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) {
					throw refuse("must be a date (YYYY-MM-DD)");
				}
				return text;
			case "Datetime":
				if (Number.isNaN(Date.parse(text))) throw refuse("must be a date and time");
				return new Date(text).toISOString();
			case "Select": {
				const options = (field.options ?? "")
					.split("\n")
					.map((option) => option.trim())
					.filter(Boolean);
				if (!options.includes(text)) throw refuse(`must be one of ${options.join(", ")}`);
				return text;
			}
			case "Link": {
				const target = field.options ?? "";
				const found =
					UUID.test(text) &&
					(isMaster(target)
						? await m.existsBy(MASTER_RULES[target].entity, { companyId, id: text })
						: await m.existsBy(Document, { companyId, doctype: target, id: text }));
				if (!found) throw refuse(`${target} does not exist`);
				return text;
			}
		}
		return null;
	}

	// The document spec of a custom DocType (not a child table) of the company; undefined when there is none. Its
	// body is the document's payload, cleaned on save; it posts nothing.
	async spec(companyId: string, doctype: string): Promise<DoctypeSpec | undefined> {
		if (isStandardDoctype(doctype)) return undefined;
		const def = await this.dataSource.manager.findOneBy(CustomDocType, { companyId, name: doctype });
		if (!def || def.isChildTable) return undefined;
		const submittable = async () => {
			if (!def.isSubmittable) throw new BusinessRuleException(`${doctype} is not submittable`);
		};
		return {
			module: def.module,
			series: def.namingSeries ?? undefined,
			handler: { onSubmit: submittable, onCancel: submittable },
			store: {
				save: async (m, doc, body) => {
					const fields = await this.fields(m, companyId, doctype);
					doc.payload = await this.clean(m, companyId, fields, body, { doctype, mandatory: false });
				},
				load: async (_m, doc) => doc.payload,
				// The lifecycle copies the payload to the amendment.
				copy: async () => {},
			},
		};
	}

	// A standard doctype's store that also keeps the body's `custom` values in its header's `custom` column.
	withCustom(
		store: DocumentStore,
		header: EntityTarget<Row>,
		companyId: string,
		doctype: string,
	): DocumentStore {
		return {
			save: async (m, doc, body) => {
				await store.save(m, doc, body);
				const fields = await this.fields(m, companyId, doctype);
				const custom = await this.clean(m, companyId, fields, (body as Row | null)?.custom, {
					doctype,
					mandatory: false,
				});
				await m.update(header, { id: doc.id }, { custom });
			},
			load: async (m, doc) => {
				const body = await store.load(m, doc);
				if (!body) return body;
				const row = await m.findOne(header, { select: { id: true, custom: true }, where: { id: doc.id } });
				return { ...body, custom: row?.custom ?? {} };
			},
			copy: async (m, from, to) => {
				await store.copy(m, from, to);
				const row = await m.findOne(header, { select: { id: true, custom: true }, where: { id: from.id } });
				if (row) await m.update(header, { id: to.id }, { custom: row.custom });
			},
		};
	}

	private summary(row: CustomDocType): CustomDocTypeSummary {
		return {
			name: row.name,
			slug: customSlug(row.name),
			module: row.module,
			isSubmittable: row.isSubmittable,
			isChildTable: row.isChildTable,
		};
	}
}

const rowOf = (ctx: Context) => (ctx.row ? ` in row ${ctx.row}` : "");
