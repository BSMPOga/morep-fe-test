import { Injectable, NotFoundException } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { DataSource, EntityMetadata, EntityTarget } from "typeorm";
import type { ColumnMetadata } from "typeorm/metadata/ColumnMetadata";
import { BusinessRuleException } from "../../common/errors";
import {
	documentPayloadSchemas,
	MASTER_DOCTYPES,
	type CustomFieldDef,
	type MasterDoctype,
	type ReportField,
	type ReportFields,
	type ReportFieldType,
	type ReportResult,
	type ReportRun,
	type ReportSettings,
	type Resource,
} from "../../shared";
import { CustomDocType } from "../customization/entities/customization.entity";
import { CustomizationService } from "../customization/customization.service";
import { DocumentHandlersService } from "../documents/document-handlers.service";
import { DOCUMENT_TABLES } from "../documents/document-tables.registry";
import { PermissionsService } from "../roles/permissions.service";
import { UserPermissionsService } from "../roles/user-permissions.service";
import { MASTER_RULES } from "../setup/master-rules";

// Bodies differ per doctype.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Next = () => string;

// One reportable field: `expr` filters, sorts and groups; `show` is selected; `joins` it needs (a link's record).
interface Col extends ReportField {
	expr: string;
	show: string;
	joins: string[];
}
interface Table {
	key: string;
	label: string;
	join: string;
	order: string | null;
	fields: Col[];
}
// A doctype as SQL: the FROM clause, the company condition, its fields and child tables, and who may read it.
interface Source {
	resource: Resource;
	from: string;
	where: string;
	newest: string;
	fields: Col[];
	tables: Table[];
	rowFilter: (userId: string) => Promise<{ sql: string; params: Row } | null>;
}

const SKIP = new Set(["id", "companyId", "parentId", "idx", "custom", "createdAt", "updatedAt"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const YES = ["1", "true", "yes"];
const NO = ["0", "false", "no"];
const humanize = (key: string) =>
	key
		.replace(/Id$/, "")
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/^./, (c) => c.toUpperCase());
const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;
const isMaster = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;
const showAs = (type: ReportFieldType, expr: string) =>
	type === "date"
		? `to_char(${expr}, 'YYYY-MM-DD')`
		: type === "datetime"
			? `to_char(${expr}, 'YYYY-MM-DD HH24:MI')`
			: expr;

// The Report Builder (docs/modules/report-builder.md): a doctype's fields as SQL, and one run of a report over them,
// filtered by the viewer's module read and user permissions.
@Injectable()
export class ReportBuilderService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly moduleRef: ModuleRef,
		private readonly permissions: PermissionsService,
		private readonly userPermissions: UserPermissionsService,
		private readonly customization: CustomizationService,
	) {}

	// The doctypes the user may read: masters, documents and the company's custom DocTypes.
	async doctypes(companyId: string, userId: string) {
		const custom = await this.dataSource.manager.find(CustomDocType, {
			where: { companyId, isChildTable: false },
			order: { name: "ASC" },
		});
		const all = [
			...Object.entries(MASTER_DOCTYPES).map(([doctype, meta]) => ({ doctype, resource: meta.resource })),
			...Object.keys(documentPayloadSchemas).map((doctype) => ({
				doctype,
				resource: this.documentModule(doctype),
			})),
			...custom.map((row) => ({ doctype: row.name, resource: row.module })),
		];
		const out: { doctype: string; kind: "master" | "document" | "custom" }[] = [];
		for (const { doctype, resource } of all) {
			if (!resource || !(await this.permissions.can(companyId, userId, resource, "read"))) continue;
			out.push({
				doctype,
				kind: isMaster(doctype) ? "master" : doctype in documentPayloadSchemas ? "document" : "custom",
			});
		}
		return out.sort((a, b) => a.doctype.localeCompare(b.doctype));
	}

	async fields(companyId: string, userId: string, doctype: string): Promise<ReportFields> {
		const source = await this.readable(companyId, userId, doctype);
		const plain = (cols: Col[]) => cols.map(({ key, label, type }) => ({ key, label, type }));
		return {
			fields: plain(source.fields),
			tables: source.tables.map((table) => ({
				key: table.key,
				label: table.label,
				fields: plain(table.fields),
			})),
		};
	}

	// The resource whose read opens the doctype; throws when the doctype is not reportable.
	async resourceOf(companyId: string, doctype: string): Promise<Resource> {
		return (await this.source(companyId, doctype)).resource;
	}

	// Checks a report's settings against the doctype without running it (for saving).
	async check(companyId: string, doctype: string, settings: ReportSettings): Promise<void> {
		this.plan(await this.source(companyId, doctype), settings);
	}

	async run(companyId: string, userId: string, doctype: string, run: ReportRun): Promise<ReportResult> {
		const source = await this.readable(companyId, userId, doctype);
		const plan = this.plan(source, run);
		const params: Row = { companyId, doctype };
		let n = 0;
		const bind = (value: unknown) => {
			const name = `p${n++}`;
			params[name] = value;
			return `:${name}`;
		};
		const where = [source.where];
		const rowFilter = await source.rowFilter(userId);
		if (rowFilter) {
			where.push(`(${rowFilter.sql})`);
			Object.assign(params, rowFilter.params);
		}
		for (const filter of plan.filters)
			where.push(this.condition(filter.col, filter.operator, filter.value, bind));

		const used = [
			...plan.columns,
			...plan.filters.map((f) => f.col),
			plan.sort?.col,
			plan.group?.col,
			plan.group?.on,
		];
		const joins = [
			...(plan.table ? [plan.table.join] : []),
			...new Set(used.flatMap((col) => col?.joins ?? [])),
		].join(" ");
		const body = `FROM ${source.from} ${joins} WHERE ${where.join(" AND ")}`;
		const exec = async (sql: string) => {
			const [query, values] = this.dataSource.driver.escapeQueryWithParameters(sql, params, {});
			return (await this.dataSource.query(query, values)) as Row[];
		};
		const page = `LIMIT ${run.limit} OFFSET ${run.offset}`;

		if (plan.group) {
			const { col, on } = plan.group;
			const aggregate = plan.group.aggregate;
			const value =
				aggregate === "Count"
					? "count(*)"
					: aggregate === "Sum"
						? `sum(${on!.expr})`
						: `round(avg(${on!.expr}), 2)`;
			const label = aggregate === "Count" ? "Count" : `${aggregate} of ${on!.label}`;
			const rows = await exec(
				`SELECT ${col.show} AS "group", ${value} AS "value" ${body} GROUP BY 1 ` +
					`ORDER BY 2 DESC NULLS LAST, 1 ASC NULLS LAST ${page}`,
			);
			const [{ total }] = await exec(
				`SELECT count(*)::int AS total FROM (SELECT 1 ${body} GROUP BY ${col.show}) g`,
			);
			const valueKey = aggregate.toLowerCase();
			return {
				columns: [
					{ key: col.key, label: col.label, type: col.type },
					{ key: valueKey, label, type: "number" },
				],
				rows: rows.map((row) => ({
					[col.key]: row.group,
					[valueKey]: aggregate === "Count" ? Number(row.value) : row.value,
				})),
				total,
			};
		}

		const order = [
			...(plan.sort
				? [`${plan.sort.col.expr} ${plan.sort.order === "desc" ? "DESC" : "ASC"} NULLS LAST`]
				: []),
			source.newest,
			...(plan.table?.order ? [plan.table.order] : []),
		];
		const rows = await exec(
			`SELECT ${plan.columns.map((col) => `${col.show} AS ${this.alias(col.key)}`).join(", ")} ${body} ` +
				`ORDER BY ${order.join(", ")} ${page}`,
		);
		const [{ total }] = await exec(`SELECT count(*)::int AS total ${body}`);
		return { columns: plan.columns.map(({ key, label, type }) => ({ key, label, type })), rows, total };
	}

	// Resolves every field a report names; refuses unknown fields, a second child table and a non-number sum.
	private plan(source: Source, settings: ReportSettings) {
		let table: Table | null = null;
		const find = (key: string): Col => {
			const own = source.fields.find((col) => col.key === key);
			if (own) return own;
			const dot = key.indexOf(".");
			const owner = dot > 0 ? source.tables.find((t) => t.key === key.slice(0, dot)) : undefined;
			const col = owner?.fields.find((f) => f.key === key);
			if (!owner || !col) throw new BusinessRuleException(`${key} is not a field of this report's doctype`);
			if (table && table !== owner) {
				throw new BusinessRuleException("Columns and filters can come from one child table only");
			}
			table = owner;
			return col;
		};
		const columns = settings.columns.map(find);
		const filters = settings.filters.map((filter) => ({ ...filter, col: find(filter.field) }));
		const sort = settings.sort ? { col: find(settings.sort.field), order: settings.sort.order } : null;
		let group: { col: Col; aggregate: string; on: Col | null } | null = null;
		if (settings.groupBy) {
			const { aggregate } = settings.groupBy;
			const on = aggregate === "Count" ? null : settings.groupBy.on ? find(settings.groupBy.on) : null;
			if (aggregate !== "Count" && on?.type !== "number") {
				throw new BusinessRuleException(`${aggregate} needs a number field`);
			}
			group = { col: find(settings.groupBy.field), aggregate, on };
		}
		return { columns, filters, sort, group, table: table as Table | null };
	}

	private condition(col: Col, operator: string, raw: string, bind: (value: unknown) => string): string {
		const value = raw.trim();
		const text = col.type === "text" || col.type === "link";
		if (operator === "is set")
			return text ? `(${col.expr} IS NOT NULL AND ${col.expr}::text <> '')` : `${col.expr} IS NOT NULL`;
		if (operator === "is not set")
			return text ? `(${col.expr} IS NULL OR ${col.expr}::text = '')` : `${col.expr} IS NULL`;
		if (operator === "like" || operator === "not like") {
			const pattern = value.includes("%") ? value : `%${value}%`;
			return `${operator === "not like" ? "NOT " : ""}COALESCE(${col.expr}::text, '') ILIKE ${bind(pattern)}`;
		}
		const sql = operator === "!=" ? "IS DISTINCT FROM" : operator;
		const refuse = (what: string) =>
			new BusinessRuleException(`${col.label}: ${value || "(empty)"} is not ${what}`);
		switch (col.type) {
			case "number":
				if (value === "" || !Number.isFinite(Number(value))) throw refuse("a number");
				return `${col.expr} ${sql} CAST(${bind(value)} AS numeric)`;
			case "date":
				if (!DATE.test(value) || Number.isNaN(Date.parse(value))) throw refuse("a date (YYYY-MM-DD)");
				return `${col.expr} ${sql} CAST(${bind(value)} AS date)`;
			case "datetime":
				if (Number.isNaN(Date.parse(value))) throw refuse("a date and time");
				return `${col.expr} ${sql} CAST(${bind(value)} AS timestamptz)`;
			case "check": {
				const yes = YES.includes(value.toLowerCase());
				if (!yes && !NO.includes(value.toLowerCase())) throw refuse("yes or no");
				if (operator !== "=" && operator !== "!=")
					throw new BusinessRuleException(`${col.label} takes = or !=`);
				return `COALESCE(${col.expr}, false) ${operator === "=" ? "=" : "<>"} ${yes}`;
			}
			default:
				return `${col.expr} ${sql} ${bind(value)}`;
		}
	}

	private async readable(companyId: string, userId: string, doctype: string): Promise<Source> {
		const source = await this.source(companyId, doctype);
		await this.permissions.assert(companyId, userId, source.resource, "read");
		return source;
	}

	private async source(companyId: string, doctype: string): Promise<Source> {
		const m = this.dataSource.manager;
		// Link join aliases, unique within this source.
		let links = 0;
		const next: Next = () => `l${links++}`;
		if (isMaster(doctype)) {
			const rule = MASTER_RULES[doctype];
			const meta = this.dataSource.getMetadata(rule.entity);
			const fields = [
				...this.entityFields(meta, "row", next),
				this.col("createdAt", "Created On", "datetime", `row."createdAt"`),
			];
			const custom = await this.customFields(companyId, doctype, `row.custom`, next);
			return {
				resource: MASTER_DOCTYPES[doctype].resource,
				from: `"${meta.tableName}" row`,
				where: `row."companyId" = :companyId`,
				newest: `row."createdAt" DESC, row.id`,
				fields: [...fields, ...custom.fields],
				tables: [
					...Object.entries(rule.children ?? {}).map(([key, child]) =>
						this.entityTable(key, child.entity, "row", next),
					),
					...custom.tables,
				],
				rowFilter: (userId) => this.userPermissions.masterFilter(companyId, userId, doctype),
			};
		}
		const docFields: Col[] = [
			this.col("name", "Name", "text", `d.name`),
			this.col(
				"docstatus",
				"Document Status",
				"text",
				`(CASE d.docstatus WHEN 0 THEN 'Draft' WHEN 1 THEN 'Submitted' ELSE 'Cancelled' END)`,
			),
			this.col("createdAt", "Created On", "datetime", `d."createdAt"`),
		];
		const tables = DOCUMENT_TABLES[doctype];
		if (doctype in documentPayloadSchemas && tables) {
			const meta = this.dataSource.getMetadata(tables.header);
			const custom = await this.customFields(companyId, doctype, `t.custom`, next);
			return {
				resource: this.documentModule(doctype) ?? "core",
				from: `documents d JOIN "${meta.tableName}" t ON t.id = d.id`,
				where: `d."companyId" = :companyId AND d.doctype = :doctype`,
				newest: `d."createdAt" DESC, d.id`,
				fields: [...docFields, ...this.entityFields(meta, "t", next), ...custom.fields],
				tables: [
					...Object.entries(tables.children).map(([key, entity]) => this.entityTable(key, entity, "t", next)),
					...custom.tables,
				],
				rowFilter: (userId) =>
					this.userPermissions.documentFilter(companyId, userId, doctype, tables.header, "d.id"),
			};
		}
		const def = await m.findOneBy(CustomDocType, { companyId, name: doctype });
		if (!def || def.isChildTable)
			throw new NotFoundException(`${doctype} is not a doctype you can report on`);
		const defs = await this.customization.fields(m, companyId, doctype);
		const own = await this.jsonFields(companyId, defs, `d.payload`, "", next);
		return {
			resource: def.module,
			from: `documents d`,
			where: `d."companyId" = :companyId AND d.doctype = :doctype`,
			newest: `d."createdAt" DESC, d.id`,
			fields: [...docFields, ...own.fields],
			tables: own.tables,
			rowFilter: (userId) =>
				this.userPermissions.documentFilter(companyId, userId, doctype, undefined, "d.id"),
		};
	}

	private documentModule(doctype: string): Resource | undefined {
		return this.moduleRef.get(DocumentHandlersService, { strict: false }).spec(doctype)?.module;
	}

	private col(key: string, label: string, type: ReportFieldType, expr: string, joins: string[] = []): Col {
		return { key, label, type, expr, show: showAs(type, expr), joins };
	}

	// An entity's columns on `alias`: links show their record's name; bookkeeping and JSON columns are left out.
	private entityFields(meta: EntityMetadata, alias: string, next: Next, prefix = ""): Col[] {
		const out: Col[] = [];
		for (const column of meta.columns) {
			const key = column.propertyName;
			if (SKIP.has(key)) continue;
			const expr = `${alias}."${column.databaseName}"`;
			const relation = column.relationMetadata;
			if (relation) {
				const target = relation.inverseEntityMetadata;
				const display = target.findColumnWithPropertyName("name")
					? "name"
					: target.relations.some((r) => r.propertyName === "document")
						? null
						: target.findColumnWithPropertyName("email")
							? "email"
							: undefined;
				if (display === undefined) continue;
				const link = next();
				const joinTable = display === null ? "documents" : `"${target.tableName}"`;
				out.push(
					this.col(prefix + key.replace(/Id$/, ""), humanize(key), "link", `${link}."${display ?? "name"}"`, [
						`LEFT JOIN ${joinTable} ${link} ON ${link}.id = ${expr}`,
					]),
				);
				continue;
			}
			const type = this.typeOf(column);
			if (type) out.push(this.col(prefix + key, humanize(key), type, expr));
		}
		return out;
	}

	private entityTable(key: string, entity: EntityTarget<Row>, parent: string, next: Next): Table {
		const meta = this.dataSource.getMetadata(entity);
		return {
			key,
			label: humanize(key),
			join: `LEFT JOIN "${meta.tableName}" c ON c."parentId" = ${parent}.id`,
			order: `c.idx`,
			fields: this.entityFields(meta, "c", next, `${key}.`),
		};
	}

	private typeOf(column: ColumnMetadata): ReportFieldType | null {
		const type = column.type;
		if (typeof type === "function") {
			return type === Number ? "number" : type === Boolean ? "check" : type === Date ? "datetime" : "text";
		}
		if (
			[
				"numeric",
				"decimal",
				"int",
				"integer",
				"smallint",
				"bigint",
				"float",
				"double precision",
				"real",
			].includes(type)
		) {
			return "number";
		}
		if (type === "date") return "date";
		if (type === "timestamptz" || type.startsWith("timestamp")) return "datetime";
		if (type === "boolean" || type === "bool") return "check";
		if (["varchar", "character varying", "text", "enum", "char"].includes(type)) return "text";
		return null;
	}

	// A standard doctype's custom fields, kept in its `custom` column.
	private async customFields(companyId: string, doctype: string, source: string, next: Next) {
		const defs = await this.customization.fields(this.dataSource.manager, companyId, doctype);
		return this.jsonFields(companyId, defs, source, "custom.", next);
	}

	// Fields kept in JSON (custom values, a custom DocType's payload); Table fields become child tables.
	private async jsonFields(
		companyId: string,
		defs: CustomFieldDef[],
		source: string,
		prefix: string,
		next: Next,
	) {
		const fields: Col[] = [];
		const tables: Table[] = [];
		for (const def of defs) {
			if (def.fieldtype === "Table") {
				if (!def.options) continue;
				const rows = await this.customization.fields(this.dataSource.manager, companyId, def.options);
				const element = `${source} -> ${quote(def.fieldname)}`;
				tables.push({
					key: prefix + def.fieldname,
					label: def.label,
					join:
						`LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(${element}) = 'array' ` +
						`THEN ${element} ELSE '[]'::jsonb END) c(value) ON true`,
					order: null,
					fields: rows
						.filter((row) => row.fieldtype !== "Table")
						.map((row) => this.jsonField(row, `c.value`, `${prefix}${def.fieldname}.`, next)),
				});
				continue;
			}
			fields.push(this.jsonField(def, source, prefix, next));
		}
		return { fields, tables };
	}

	private jsonField(def: CustomFieldDef, source: string, prefix: string, next: Next): Col {
		const raw = `NULLIF(${source} ->> ${quote(def.fieldname)}, '')`;
		const key = prefix + def.fieldname;
		switch (def.fieldtype) {
			case "Int":
			case "Float":
			case "Currency":
				return this.col(
					key,
					def.label,
					"number",
					`(CASE WHEN ${raw} ~ '^-?[0-9.]+$' THEN ${raw}::numeric END)`,
				);
			case "Date":
				return this.col(
					key,
					def.label,
					"date",
					`(CASE WHEN ${raw} ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(${raw}, 10)::date END)`,
				);
			case "Datetime":
				return this.col(
					key,
					def.label,
					"datetime",
					`(CASE WHEN ${raw} ~ '^\\d{4}-' THEN ${raw}::timestamptz END)`,
				);
			case "Check":
				return this.col(key, def.label, "check", `(${raw} IN ('true', '1'))`);
			case "Link": {
				const target = def.options ?? "";
				const table = isMaster(target)
					? `"${this.dataSource.getMetadata(MASTER_RULES[target].entity).tableName}"`
					: "documents";
				const link = next();
				return this.col(key, def.label, "link", `${link}.name`, [
					`LEFT JOIN ${table} ${link} ON ${link}.id::text = ${raw}`,
				]);
			}
			default:
				return this.col(key, def.label, "text", raw);
		}
	}

	private alias(key: string) {
		return `"${key.replace(/"/g, "")}"`;
	}
}
