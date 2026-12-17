import { ForbiddenException, Injectable } from "@nestjs/common";
import { DataSource, EntityTarget, In } from "typeorm";
import { MASTER_DOCTYPES, type MasterDoctype, type MyUserPermission } from "../../shared";
import {
	CustomDocType,
	CustomDocTypeField,
	CustomField,
} from "../customization/entities/customization.entity";
import { MASTER_RULES } from "../setup/master-rules";
import { UserPermission } from "./entities/user-permission.entity";

// Rows and bodies differ per doctype.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

// A link field to a master doctype: a column of a table, or a custom field (docs/modules/customization.md) kept in a
// `custom` column (`json` custom) or in a custom DocType's payload (`json` payload, read from the body itself).
interface Link {
	property: string;
	doctype: MasterDoctype;
	column?: string;
	json?: "custom" | "payload";
}

const valueOf = (link: Link, body: Row): unknown =>
	link.json === "custom" ? (body.custom as Row | undefined)?.[link.property] : body[link.property];
// Custom fieldnames are lower case letters, digits and underscores, so they are safe in SQL.
const sqlOf = (link: Link, alias: string) =>
	link.column ? `CAST(${alias}."${link.column}" AS text)` : `${alias}.${link.json}->>'${link.property}'`;

// What a user may use, when checking one doctype: the restricted master doctypes with their allowed ids, and the
// groups that do not pass on to their descendants. Empty `ids`: nothing is restricted.
export interface Allowed {
	ids: Map<MasterDoctype, Set<string>>;
	hidden: Set<string>;
}

// A record or body to check: its table (none for a custom DocType's record), its values, and its child tables
// (field -> table).
export interface Checked {
	entity?: EntityTarget<Row>;
	body: Row;
	children?: Record<string, EntityTarget<Row>>;
}

// A SQL condition with its named parameters.
export interface Condition {
	sql: string;
	params: Record<string, unknown>;
}

const isMaster = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;
// supplierId -> Supplier, setWarehouseId -> Set Warehouse.
const label = (property: string) =>
	property
		.replace(/Id$/, "")
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/^./, (first) => first.toUpperCase());

// Record-level access (docs/modules/user-permissions.md), after Frappe's has_user_permission: the record itself when
// its doctype is restricted, then every link field to a restricted doctype. Links to the record's own doctype (tree
// parents) are not checked. An empty link passes.
@Injectable()
export class UserPermissionsService {
	private masterOf?: Map<unknown, MasterDoctype>;

	constructor(private readonly dataSource: DataSource) {}

	mine(companyId: string, userId: string): Promise<MyUserPermission[]> {
		return this.dataSource.getRepository(UserPermission).find({
			select: { allow: true, forValue: true, applicableFor: true, isDefault: true },
			where: { companyId, userId },
			order: { allow: "ASC", createdAt: "ASC" },
		});
	}

	// The user's allowed records for checking `doctype`: rows for every doctype or for this one, with descendants.
	async allowed(companyId: string, userId: string, doctype: string): Promise<Allowed> {
		const rows = await this.dataSource.getRepository(UserPermission).find({ where: { companyId, userId } });
		const allowed: Allowed = { ids: new Map(), hidden: new Set() };
		for (const row of rows) {
			if ((row.applicableFor && row.applicableFor !== doctype) || !isMaster(row.allow)) continue;
			const ids = allowed.ids.get(row.allow) ?? new Set<string>();
			allowed.ids.set(row.allow, ids);
			if (row.hideDescendants) allowed.hidden.add(row.forValue);
			for (const id of await this.withDescendants(row.allow, row.forValue, row.hideDescendants)) ids.add(id);
		}
		return allowed;
	}

	// A list condition on a document doctype: leaves out documents whose header links to a refused record. `id` is
	// the documents' id column; a draft never saved has no header and passes. Null when nothing applies.
	async documentFilter(
		companyId: string,
		userId: string,
		doctype: string,
		header: EntityTarget<Row> | undefined,
		id: string,
	): Promise<Condition | null> {
		const allowed = await this.allowed(companyId, userId, doctype);
		if (!allowed.ids.size) return null;
		const custom = await this.customLinks(companyId, doctype);
		if (!header) {
			// A custom DocType's record: its link fields are in the payload.
			const parts = this.linkConditions(allowed, custom.links, id.split(".")[0]);
			return parts.sql.length ? { sql: parts.sql.join(" AND "), params: parts.params } : null;
		}
		const parts = this.linkConditions(allowed, [...this.links(header, doctype), ...custom.links], "h");
		if (!parts.sql.length) return null;
		const table = this.dataSource.getMetadata(header).tableName;
		return {
			sql: `NOT EXISTS (SELECT 1 FROM "${table}" h WHERE h.id = ${id} AND NOT (${parts.sql.join(" AND ")}))`,
			params: parts.params,
		};
	}

	// A list condition on a master doctype, on the alias `row`: the record itself and its link fields.
	async masterFilter(companyId: string, userId: string, doctype: MasterDoctype): Promise<Condition | null> {
		const allowed = await this.allowed(companyId, userId, doctype);
		if (!allowed.ids.size) return null;
		const links = [
			...this.links(MASTER_RULES[doctype].entity, doctype),
			...(await this.customLinks(companyId, doctype)).links,
		];
		const parts = this.linkConditions(allowed, links, "row");
		const own = allowed.ids.get(doctype);
		if (own) {
			parts.sql.push(`row.id = ANY(CAST(:upSelf AS uuid[]))`);
			parts.params.upSelf = [...own];
		}
		return parts.sql.length ? { sql: parts.sql.join(" AND "), params: parts.params } : null;
	}

	// Throws a 403 naming the first refused link. `id` is the record's id for a master (null when creating it);
	// `parentField` lets a new tree row in under an allowed group. `body` may be loaded only when something applies.
	async assert(
		companyId: string,
		userId: string,
		doctype: string,
		load: () => Promise<Checked>,
		record: { id?: string | null; parentField?: string } = {},
	): Promise<void> {
		const allowed = await this.allowed(companyId, userId, doctype);
		if (!allowed.ids.size) return;
		const { entity, body, children = {} } = await load();
		const own = isMaster(doctype) ? allowed.ids.get(doctype) : undefined;
		if (own && record.id !== undefined) {
			const parent = record.parentField ? (body[record.parentField] as string | null) : null;
			const ok = record.id
				? own.has(record.id)
				: Boolean(parent && own.has(parent) && !allowed.hidden.has(parent));
			if (!ok) {
				const name = record.id ? await this.nameOf(doctype as MasterDoctype, record.id) : "a new record";
				throw new ForbiddenException(`Not allowed for ${doctype}: ${name}`);
			}
		}
		const refuse = async (link: Link, value: string, row?: number) => {
			const where = row ? `in row ${row}, field ${label(link.property)}` : `in field ${label(link.property)}`;
			throw new ForbiddenException(
				`You are not allowed to access this ${doctype} record because it is linked to ${link.doctype} ` +
					`'${await this.nameOf(link.doctype, value)}' ${where}`,
			);
		};
		const custom = await this.customLinks(companyId, doctype);
		for (const link of [...(entity ? this.links(entity, doctype) : []), ...custom.links]) {
			const value = valueOf(link, body);
			const ids = allowed.ids.get(link.doctype);
			if (ids && value && !ids.has(String(value))) await refuse(link, String(value));
		}
		const tables: [string, Link[]][] = [
			...Object.entries(children).map(([field, child]): [string, Link[]] => [
				field,
				this.links(child, doctype),
			]),
			...Object.entries(custom.tables),
		];
		for (const [field, links] of tables) {
			for (const [index, line] of ((body[field] as Row[] | undefined) ?? []).entries()) {
				for (const link of links) {
					const value = valueOf(link, line);
					const ids = allowed.ids.get(link.doctype);
					if (ids && value && !ids.has(String(value))) await refuse(link, String(value), index + 1);
				}
			}
		}
	}

	// The ids of `docIds` the user may see in lists (header links only), for the workflow inbox and alerts.
	async visible(
		companyId: string,
		userId: string,
		doctype: string,
		header: EntityTarget<Row> | undefined,
		docIds: string[],
	): Promise<Set<string>> {
		const filter = await this.documentFilter(companyId, userId, doctype, header, "d.id");
		if (!filter || !docIds.length) return new Set(docIds);
		const rows: { id: string }[] = await this.dataSource
			.createQueryBuilder()
			.select("d.id", "id")
			.from("documents", "d")
			.where("d.id = ANY(CAST(:docIds AS uuid[]))", { docIds })
			.andWhere(filter.sql, filter.params)
			.getRawMany();
		return new Set(rows.map((row) => row.id));
	}

	// The table's link columns to master doctypes, leaving out links to `self`.
	private links(entity: EntityTarget<Row>, self: string): Link[] {
		this.masterOf ??= new Map(
			Object.entries(MASTER_RULES).map(([doctype, rule]) => [rule.entity, doctype as MasterDoctype]),
		);
		const masterOf = this.masterOf;
		return this.dataSource.getMetadata(entity).manyToOneRelations.flatMap((relation) => {
			const doctype = masterOf.get(relation.inverseEntityMetadata.target);
			const join = relation.joinColumns[0];
			return doctype && doctype !== self && join
				? [{ property: join.propertyName, column: join.databaseName, doctype }]
				: [];
		});
	}

	// The custom Link fields to master doctypes: a standard doctype's custom fields (in `custom`), or a custom
	// DocType's fields (in the payload) and its Table fields' child fields (field -> links).
	private async customLinks(
		companyId: string,
		doctype: string,
	): Promise<{ links: Link[]; tables: Record<string, Link[]> }> {
		const m = this.dataSource.manager;
		const toLinks = (rows: { fieldname: string; options: string | null }[], json: Link["json"]): Link[] =>
			rows.flatMap((row) =>
				row.options && isMaster(row.options) && row.options !== doctype
					? [{ property: row.fieldname, doctype: row.options, json }]
					: [],
			);
		if (isMaster(doctype) || !(await m.existsBy(CustomDocType, { companyId, name: doctype }))) {
			const rows = await m.findBy(CustomField, { companyId, doctype, fieldtype: "Link" });
			return { links: toLinks(rows, "custom"), tables: {} };
		}
		const fieldsOf = async (name: string): Promise<CustomDocTypeField[]> => {
			const def = await m.findOneBy(CustomDocType, { companyId, name });
			if (!def) return [];
			return m.findBy(CustomDocTypeField, { companyId, parentId: def.id, fieldtype: In(["Link", "Table"]) });
		};
		const fields = await fieldsOf(doctype);
		const tables: Record<string, Link[]> = {};
		for (const table of fields.filter((field) => field.fieldtype === "Table" && field.options)) {
			const child = await fieldsOf(table.options as string);
			tables[table.fieldname] = toLinks(
				child.filter((field) => field.fieldtype === "Link"),
				"payload",
			);
		}
		return {
			links: toLinks(
				fields.filter((field) => field.fieldtype === "Link"),
				"payload",
			),
			tables,
		};
	}

	private linkConditions(allowed: Allowed, links: Link[], alias: string) {
		const sql: string[] = [];
		const params: Record<string, unknown> = {};
		for (const link of links) {
			const ids = allowed.ids.get(link.doctype);
			if (!ids) continue;
			const param = `up${sql.length}`;
			const value = sqlOf(link, alias);
			sql.push(`(${value} IS NULL OR ${value} = ANY(CAST(:${param} AS text[])))`);
			params[param] = [...ids];
		}
		return { sql, params };
	}

	private async withDescendants(doctype: MasterDoctype, id: string, hide: boolean): Promise<string[]> {
		const rule = MASTER_RULES[doctype];
		if (hide || !rule.parentField) return [id];
		const table = this.dataSource.getMetadata(rule.entity).tableName;
		const rows: { id: string }[] = await this.dataSource.query(
			`WITH RECURSIVE below AS (
				SELECT id FROM "${table}" WHERE id = $1
				UNION SELECT c.id FROM "${table}" c JOIN below b ON c."${rule.parentField}" = b.id
			) SELECT id FROM below`,
			[id],
		);
		return rows.map((row) => row.id);
	}

	private async nameOf(doctype: MasterDoctype, id: string): Promise<string> {
		const table = this.dataSource.getMetadata(MASTER_RULES[doctype].entity).tableName;
		const [row] = await this.dataSource.query(`SELECT name FROM "${table}" WHERE id::text = $1`, [id]);
		return row?.name ?? id;
	}
}
