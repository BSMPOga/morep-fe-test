import { HttpException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { DataSource, EntityTarget } from "typeorm";
import type { z } from "zod";
import { BusinessRuleException, ValidationException } from "../../common/errors";
import {
	csvLine,
	csvLines,
	documentPayloadSchemas,
	MASTER_DOCTYPES,
	masterSchemas,
	MAX_IMPORT_ROWS,
	type CustomFieldDef,
	type DataImportResult,
	type ImportColumn,
	type ImportLogRow,
	type ImportOptions,
	type ImportPreview,
	type MasterDoctype,
} from "../../shared";
import { CustomDocType } from "../customization/entities/customization.entity";
import { CustomizationService } from "../customization/customization.service";
import { DOCUMENT_TABLES } from "../documents/document-tables.registry";
import { DocumentsController } from "../documents/documents.controller";
import { PermissionsService } from "../roles/permissions.service";
import { AuditService } from "../platform/audit.service";
import { Document } from "../platform/entities/document.entity";
import { MASTER_RULES } from "../setup/master-rules";
import { MastersController } from "../setup/masters.controller";
import { DataImport } from "./entities/data-import.entity";

// Bodies differ per doctype.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Kind = "boolean" | "number" | "text";

// A field a column can fill: its value kind, and for a link the doctype whose names it takes.
interface Target {
	kind: Kind;
	link?: string;
}

// What a doctype's file may hold: top-level fields, child tables' fields, custom fields (`custom.*`).
interface Shape {
	kind: "master" | "document" | "custom";
	fields: Map<string, Target>;
	tables: Map<string, Map<string, Target>>;
	custom: Map<string, Target>;
	submittable: boolean;
}

// A mapped column: where its value goes (`table` for a child table field, `custom` for a custom field).
interface Column {
	index: number;
	key: string;
	table?: string;
	custom?: boolean;
	target: Target;
	// The column holds the linked record's name, not its id.
	byName?: boolean;
}

interface Parsed {
	columns: ImportColumn[];
	mapped: Column[];
	nameColumn?: number;
	records: { rows: number[]; lines: string[][] }[];
}

const isMaster = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WRAPPERS = ["optional", "nullable", "default", "prefault", "catch", "readonly", "nonoptional"];

// A zod schema without its optional, default and transform wrappers.
function unwrap(schema: z.ZodType): z.ZodType {
	let current = schema as z.ZodType & { _zod: { def: Row } };
	for (;;) {
		const def = current._zod.def;
		if (WRAPPERS.includes(def.type)) current = def.innerType;
		else if (def.type === "pipe") current = def.in;
		else return current;
	}
}
const defOf = (schema: z.ZodType) => (unwrap(schema) as unknown as { _zod: { def: Row } })._zod.def;
const kindOf = (schema: z.ZodType): Kind => {
	const type = defOf(schema).type;
	return type === "boolean" ? "boolean" : type === "number" ? "number" : "text";
};

// Records from a CSV file, through the same code as the forms (docs/modules/data-import.md): each master by the
// masters controller, each document by the documents controller, one record at a time.
@Injectable()
export class DataImportService {
	private readonly logger = new Logger(DataImportService.name);
	private masterOf?: Map<unknown, MasterDoctype>;

	constructor(
		private readonly dataSource: DataSource,
		private readonly moduleRef: ModuleRef,
		private readonly customization: CustomizationService,
		private readonly permissions: PermissionsService,
		private readonly audit: AuditService,
	) {}

	async doctypes(companyId: string) {
		const custom = await this.dataSource.manager.find(CustomDocType, {
			where: { companyId, isChildTable: false },
			order: { name: "ASC" },
		});
		return [
			...Object.keys(MASTER_DOCTYPES).map((doctype) => ({ doctype, kind: "master", submittable: false })),
			...Object.keys(documentPayloadSchemas).map((doctype) => ({
				doctype,
				kind: "document",
				submittable: true,
			})),
			...custom.map((row) => ({ doctype: row.name, kind: "custom", submittable: row.isSubmittable })),
		];
	}

	// The header row: every field, a link by its name form (customerGroup for customerGroupId).
	async template(companyId: string, doctype: string): Promise<string> {
		const shape = await this.shape(companyId, doctype);
		const header = (fields: Map<string, Target>, prefix = "") =>
			[...fields].map(([key, target]) => prefix + (target.link ? key.replace(/Id$/, "") : key));
		return (
			csvLine([
				...header(shape.fields),
				...[...shape.tables].flatMap(([table, fields]) => header(fields, `${table}.`)),
				...header(shape.custom, "custom."),
			]) + "\r\n"
		);
	}

	async preview(
		companyId: string,
		doctype: string,
		text: string,
		options: ImportOptions,
	): Promise<ImportPreview> {
		const shape = await this.shape(companyId, doctype);
		const parsed = this.parse(shape, text, options);
		const sample: Row[] = [];
		for (const record of parsed.records.slice(0, 20)) {
			sample.push(await this.body(shape, parsed, record.lines, async (_link, value) => value));
		}
		return { columns: parsed.columns, records: parsed.records.length, sample };
	}

	async run(
		companyId: string,
		actorId: string,
		doctype: string,
		fileName: string,
		text: string,
		options: ImportOptions,
	): Promise<DataImportResult> {
		const shape = await this.shape(companyId, doctype);
		if (options.importType === "Update Existing Records" && shape.kind !== "master") {
			throw new BusinessRuleException("Update Existing Records works on masters only");
		}
		const parsed = this.parse(shape, text, options);
		const names = new Map<string, string>();
		const resolve = async (link: string, value: string) => {
			if (UUID.test(value)) return value;
			const key = `${link}\u0000${value}`;
			if (!names.has(key)) {
				const id = await this.idOf(companyId, link, value);
				if (!id) throw new BusinessRuleException(`${link} ${value} not found`);
				names.set(key, id);
			}
			return names.get(key) as string;
		};
		const log: ImportLogRow[] = [];
		for (const record of parsed.records) {
			try {
				const body = await this.body(shape, parsed, record.lines, resolve);
				const name = await this.save(companyId, doctype, shape, parsed, record.lines[0], body, options);
				log.push({ rows: record.rows, success: true, name });
			} catch (error) {
				const failure = error as Error & { saved?: string };
				log.push({ rows: record.rows, success: false, name: failure.saved, message: this.message(error) });
			}
		}
		const imported = log.filter((row) => row.success).length;
		const saved = await this.dataSource.manager.save(
			this.dataSource.manager.create(DataImport, {
				companyId,
				doctype,
				importType: options.importType,
				submitAfterImport: options.submitAfterImport,
				fileName,
				status: imported === log.length ? "Success" : imported ? "Partial Success" : "Error",
				total: log.length,
				imported,
				log,
				createdById: actorId,
			}),
		);
		return this.result(saved);
	}

	// The company's imports, newest first: all of them with core read, else the user's own.
	async list(companyId: string, userId: string): Promise<DataImportResult[]> {
		const all = await this.seesAll(companyId, userId);
		const rows = await this.dataSource.manager.find(DataImport, {
			where: { companyId, ...(all ? {} : { createdById: userId }) },
			order: { createdAt: "DESC" },
			take: 100,
		});
		return rows.map((row) => ({ ...this.result(row), log: [] }));
	}

	async find(companyId: string, userId: string, id: string): Promise<DataImportResult> {
		const all = await this.seesAll(companyId, userId);
		const row = UUID.test(id)
			? await this.dataSource.manager.findOneBy(DataImport, {
					companyId,
					id,
					...(all ? {} : { createdById: userId }),
				})
			: null;
		if (!row) throw new NotFoundException("Data Import not found");
		return this.result(row);
	}

	// One record through the forms' code. A document whose body fails is deleted again; one that fails to submit
	// stays a draft, named on the error.
	private async save(
		companyId: string,
		doctype: string,
		shape: Shape,
		parsed: Parsed,
		first: string[],
		body: Row,
		options: ImportOptions,
	): Promise<string> {
		if (shape.kind === "master") {
			const masters = this.moduleRef.get(MastersController, { strict: false });
			if (options.importType === "Insert New Records") return (await masters.create(doctype, body)).name;
			const name = (first[parsed.nameColumn as number] ?? "").trim();
			const entity = MASTER_RULES[doctype as MasterDoctype].entity;
			const existing = name ? await this.dataSource.manager.findOneBy(entity, { companyId, name }) : null;
			if (!existing) throw new BusinessRuleException(`${doctype} ${name || "(no name)"} not found`);
			return (await masters.update(doctype, existing.id, body)).name;
		}
		const documents = this.moduleRef.get(DocumentsController, { strict: false });
		const doc = await documents.create(doctype);
		try {
			await documents.saveDraft(doctype, doc.name, body);
		} catch (error) {
			await this.dataSource.transaction(async (m) => {
				await m.delete(Document, { id: doc.id });
				await this.audit.record(m, {
					companyId,
					actorId: doc.createdById ?? undefined,
					action: "delete",
					entityType: doctype,
					entityId: doc.name,
					changes: { reason: "Data Import: the row failed" },
				});
			});
			throw error;
		}
		if (options.submitAfterImport && shape.submittable) {
			try {
				await documents.submit(doctype, doc.name);
			} catch (error) {
				throw Object.assign(new Error(`Saved as draft ${doc.name}; not submitted: ${this.message(error)}`), {
					saved: doc.name,
				});
			}
		}
		return doc.name;
	}

	// Maps the header, groups the lines into records, and checks the file's size.
	private parse(shape: Shape, text: string, options: ImportOptions): Parsed {
		const [header, ...lines] = csvLines(text);
		if (!header || !lines.length) throw new BusinessRuleException("The file has no rows to import");
		if (lines.length > MAX_IMPORT_ROWS) {
			throw new BusinessRuleException(`A file can have at most ${MAX_IMPORT_ROWS} rows`);
		}
		const update = options.importType === "Update Existing Records";
		const columns: ImportColumn[] = [];
		const mapped: Column[] = [];
		let nameColumn: number | undefined;
		header.values.forEach((raw, index) => {
			const header = raw.trim();
			if (header === "name" && update) {
				nameColumn = index;
				columns.push({ header, field: "name" });
				return;
			}
			const column = this.column(shape, header, index);
			if (column) {
				mapped.push(column);
				const field = column.byName ? `${column.key} (by name)` : column.key;
				columns.push({
					header,
					field: column.table ? `${column.table}.${field}` : column.custom ? `custom.${field}` : field,
				});
			} else columns.push({ header, warning: `Column ${header || index + 1} is not a field; it is skipped` });
		});
		if (update && nameColumn === undefined) {
			throw new BusinessRuleException("Add a name column to update existing records");
		}
		const top = [...mapped.filter((column) => !column.table).map((column) => column.index), nameColumn ?? -1];
		const records: Parsed["records"] = [];
		for (const line of lines) {
			const starts = top.some((index) => (line.values[index] ?? "").trim());
			const last = records[records.length - 1];
			if (starts || !last) records.push({ rows: [line.row], lines: [line.values] });
			else {
				last.rows.push(line.row);
				last.lines.push(line.values);
			}
		}
		return { columns, mapped, nameColumn, records };
	}

	private column(shape: Shape, header: string, index: number): Column | null {
		const find = (fields: Map<string, Target>, key: string) => {
			const target = fields.get(key);
			if (target) return { key, target };
			const link = fields.get(`${key}Id`);
			return link?.link ? { key: `${key}Id`, target: link, byName: true } : null;
		};
		const [first, rest] = header.includes(".")
			? [header.slice(0, header.indexOf(".")), header.slice(header.indexOf(".") + 1)]
			: [header, ""];
		if (!rest) {
			const found = find(shape.fields, first);
			return found ? { index, ...found } : null;
		}
		if (first === "custom" && shape.kind !== "custom") {
			const target = shape.custom.get(rest);
			return target ? { index, key: rest, custom: true, target, byName: Boolean(target.link) } : null;
		}
		const table = shape.tables.get(first);
		const found = table ? find(table, rest) : null;
		return found ? { index, table: first, ...found } : null;
	}

	// The body of one record: top-level values from its first line, a child row from every line with values for
	// that table. Empty values are left out, so defaults apply.
	private async body(
		shape: Shape,
		parsed: Parsed,
		lines: string[][],
		resolve: (link: string, value: string) => Promise<string>,
	): Promise<Row> {
		const body: Row = {};
		const value = async (column: Column, raw: string) => {
			const text = raw.trim();
			const { kind, link } = column.target;
			if (link && (column.byName || shape.kind === "custom" || column.custom)) return resolve(link, text);
			if (kind === "boolean") {
				const lower = text.toLowerCase();
				if (["1", "yes", "true"].includes(lower)) return true;
				if (["0", "no", "false"].includes(lower)) return false;
			}
			if (kind === "number" && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
			return text;
		};
		for (const [index, line] of lines.entries()) {
			const rows = new Map<string, Row>();
			for (const column of parsed.mapped) {
				const raw = line[column.index] ?? "";
				if (!raw.trim()) continue;
				if (column.table) {
					const row = rows.get(column.table) ?? {};
					row[column.key] = await value(column, raw);
					rows.set(column.table, row);
				} else if (index === 0) {
					const into = column.custom ? (body.custom ??= {}) : body;
					into[column.key] = await value(column, raw);
				}
			}
			for (const [table, row] of rows) (body[table] ??= []).push(row);
		}
		return body;
	}

	// The fields a doctype's file may hold, from its schema and tables (masters and documents) or its definition
	// (custom DocTypes).
	private async shape(companyId: string, doctype: string): Promise<Shape> {
		const m = this.dataSource.manager;
		const customFields = (defs: CustomFieldDef[]) =>
			new Map(
				defs
					.filter((def) => def.fieldtype !== "Table")
					.map((def): [string, Target] => [
						def.fieldname,
						{
							kind: def.fieldtype === "Check" ? "boolean" : def.fieldtype === "Int" ? "number" : "text",
							link: def.fieldtype === "Link" ? (def.options ?? undefined) : undefined,
						},
					]),
			);
		if (isMaster(doctype) || doctype in documentPayloadSchemas) {
			const master = isMaster(doctype);
			const schema = (master
				? masterSchemas[doctype]
				: documentPayloadSchemas[doctype as keyof typeof documentPayloadSchemas]) as unknown as z.ZodType;
			const entity = master ? MASTER_RULES[doctype].entity : DOCUMENT_TABLES[doctype]?.header;
			const children: Record<string, EntityTarget<Row>> = master
				? Object.fromEntries(
						Object.entries(MASTER_RULES[doctype].children ?? {}).map(([key, child]) => [key, child.entity]),
					)
				: (DOCUMENT_TABLES[doctype]?.children ?? {});
			const fields = new Map<string, Target>();
			const tables = new Map<string, Map<string, Target>>();
			for (const [key, field] of Object.entries(defOf(schema).shape as Record<string, z.ZodType>)) {
				const def = defOf(field);
				if (def.type === "array" && defOf(def.element).type === "object") {
					tables.set(key, this.targets(defOf(def.element).shape, children[key]));
				} else fields.set(key, this.targets({ [key]: field }, entity).get(key) as Target);
			}
			return {
				kind: master ? "master" : "document",
				fields,
				tables,
				custom: customFields(await this.customization.fields(m, companyId, doctype)),
				submittable: !master,
			};
		}
		const def = await m.findOneBy(CustomDocType, { companyId, name: doctype, isChildTable: false });
		if (!def) throw new BusinessRuleException(`Unknown doctype ${doctype}`);
		const fields = await this.customization.fields(m, companyId, doctype);
		const tables = new Map<string, Map<string, Target>>();
		for (const table of fields.filter((field) => field.fieldtype === "Table")) {
			tables.set(
				table.fieldname,
				customFields(await this.customization.fields(m, companyId, table.options ?? "")),
			);
		}
		return {
			kind: "custom",
			fields: customFields(fields),
			tables,
			custom: new Map(),
			submittable: def.isSubmittable,
		};
	}

	// Each schema field's kind, and the master doctype of the entity's link columns among them.
	private targets(shape: Record<string, z.ZodType>, entity?: EntityTarget<Row>): Map<string, Target> {
		this.masterOf ??= new Map(
			Object.entries(MASTER_RULES).map(([doctype, rule]) => [rule.entity, doctype as MasterDoctype]),
		);
		const links = new Map<string, string>();
		for (const relation of entity ? this.dataSource.getMetadata(entity).manyToOneRelations : []) {
			const doctype = this.masterOf.get(relation.inverseEntityMetadata.target);
			const join = relation.joinColumns[0];
			if (doctype && join) links.set(join.propertyName, doctype);
		}
		return new Map(
			Object.entries(shape).map(([key, field]): [string, Target] => [
				key,
				{ kind: kindOf(field), link: links.get(key) },
			]),
		);
	}

	// A master's id, or a custom DocType record's id, by name in the company.
	private async idOf(companyId: string, doctype: string, name: string): Promise<string | null> {
		const m = this.dataSource.manager;
		const row = isMaster(doctype)
			? await m.findOne(MASTER_RULES[doctype].entity, { select: { id: true }, where: { companyId, name } })
			: await m.findOne(Document, { select: { id: true }, where: { companyId, doctype, name } });
		return (row?.id as string | undefined) ?? null;
	}

	private seesAll(companyId: string, userId: string): Promise<boolean> {
		return this.permissions.assert(companyId, userId, "core", "read").then(
			() => true,
			() => false,
		);
	}

	private message(error: unknown): string {
		if (error instanceof ValidationException) {
			return error.fieldErrors.map((field) => `${field.field}: ${field.message}`).join("; ");
		}
		if (error instanceof HttpException || (error instanceof Error && !(error instanceof TypeError))) {
			return error.message;
		}
		this.logger.error(error);
		return "Unexpected error; the record was not imported";
	}

	private result(row: DataImport): DataImportResult {
		return {
			id: row.id,
			doctype: row.doctype,
			importType: row.importType,
			submitAfterImport: row.submitAfterImport,
			fileName: row.fileName,
			status: row.status,
			total: row.total,
			imported: row.imported,
			log: row.log,
			createdAt: row.createdAt.toISOString(),
		};
	}
}
