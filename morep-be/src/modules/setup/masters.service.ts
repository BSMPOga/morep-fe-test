import { BusinessRuleException, validationError, ValidationException } from "../../common/errors";
import { Injectable, NotFoundException } from "@nestjs/common";
import {
	likePattern,
	MASTER_DOCTYPES,
	masterSchemas,
	type ListPageQuery,
	type MasterDoctype,
	type NotificationEvent,
	type OptionsQuery,
} from "../../shared";
import Decimal from "decimal.js";
import {
	DataSource,
	EntityManager,
	EntityTarget,
	In,
	Not,
	QueryFailedError,
	SelectQueryBuilder,
} from "typeorm";
import { Company } from "../company/entities/company.entity";
import { NotificationsService } from "../notifications/notifications.service";
import { CustomizationService } from "../customization/customization.service";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { AuditService } from "../platform/audit.service";
import { AuditLog } from "../platform/entities/audit-log.entity";
import { UserPermissionsService } from "../roles/user-permissions.service";
import { MASTER_RULES, MasterRule } from "./master-rules";

// Rows and inputs differ per doctype; the zod schemas and entities type them at the edges.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export const isMasterDoctype = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;

// Fields a link picker may need besides the id and name, for filtering (groups, disabled rows, account types).
const OPTION_FIELDS = [
	"isGroup",
	"disabled",
	"enabled",
	"rootType",
	"accountType",
	"buying",
	"selling",
	"stockUomId",
	"isFixedAsset",
	"isStockItem",
	"hasBatchNo",
	"hasSerialNo",
	"itemId",
	"expiryDate",
];

// Tables that link to masters but are not masters, by how a delete message names them.
const OTHER_TABLES: Record<string, string> = {
	gl_entries: "GL Entry",
	stock_ledger_entries: "Stock Ledger Entry",
	companies: "the company settings",
	assets: "Asset",
	asset_movement_items: "Asset Movement",
	asset_repairs: "Asset Repair",
	asset_repair_invoices: "Asset Repair",
	asset_maintenance_logs: "Asset Maintenance Log",
};

// Create, read, update and delete for every setup master, scoped to one company. The generic rules live here:
// names are unique per company, links must exist in the same company, a tree row's parent must be a group and not
// its own descendant. Links are foreign keys, so a row that anything links to cannot be deleted, and a rename
// changes only the row itself. Per-doctype rules are in MASTER_RULES. With a user, the user's user permissions
// filter lists and pickers and guard reads and writes (docs/modules/user-permissions.md).
@Injectable()
export class MastersService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly audit: AuditService,
		private readonly naming: NamingSeriesService,
		private readonly userPermissions: UserPermissionsService,
		private readonly customization: CustomizationService,
		private readonly notifications: NotificationsService,
	) {}

	// Rows with each link's current name beside its id (parentAccountId -> parentAccount), for lists and trees.
	async list(companyId: string, doctype: MasterDoctype, userId: string): Promise<Row[]> {
		const rule = MASTER_RULES[doctype];
		const qb = this.dataSource
			.getRepository(rule.entity)
			.createQueryBuilder("row")
			.where("row.companyId = :companyId", { companyId })
			.orderBy("row.name", "ASC")
			.take(10000);
		await this.restrict(qb, companyId, doctype, userId);
		const rows = await qb.getMany();
		const named = await this.withNames(this.dataSource.manager, doctype, rows);
		await rule.computed?.(this.dataSource.manager, named);
		return named;
	}

	// One page of the list screen or of one tree level, filtered and sorted in the database, with the count of every
	// match. A filter on a link (itemGroup for itemGroupId) matches the linked row's name.
	async page(
		companyId: string,
		doctype: MasterDoctype,
		query: ListPageQuery,
		userId: string,
	): Promise<{ rows: Row[]; total: number }> {
		const rule = MASTER_RULES[doctype];
		const meta = this.dataSource.getMetadata(rule.entity);
		const links: Record<string, MasterDoctype> = {
			...rule.links,
			...(rule.parentField ? { [rule.parentField]: doctype } : {}),
		};
		const qb = this.dataSource
			.getRepository(rule.entity)
			.createQueryBuilder("row")
			.where("row.companyId = :companyId", { companyId });
		await this.restrict(qb, companyId, doctype, userId);
		const refuse = (field: string, message: string) => new ValidationException([{ field, message }]);
		Object.entries(query.filters).forEach(([key, value], i) => {
			if (!value) return;
			const param = `filter${i}`;
			const link = links[`${key}Id`];
			const column = meta.findColumnWithPropertyName(key);
			if (link) {
				const table = this.dataSource.getMetadata(MASTER_RULES[link].entity).tableName;
				qb.andWhere(`row.${key}Id IN (SELECT id FROM "${table}" WHERE name ILIKE :${param})`, {
					[param]: likePattern(value),
				});
			} else if (column && (column.type === Boolean || column.type === "boolean")) {
				if (value !== "Yes" && value !== "No") throw refuse(key, "Choose Yes or No");
				qb.andWhere(`row.${key} = :${param}`, { [param]: value === "Yes" });
			} else if (column) {
				qb.andWhere(`CAST(row.${key} AS text) ILIKE :${param}`, { [param]: likePattern(value) });
			} else {
				throw refuse(key, "This list cannot be filtered by this field");
			}
		});
		if (query.parent) {
			if (!rule.parentField) throw refuse("parent", `${doctype} is not a tree`);
			const field = `row.${rule.parentField}`;
			if (query.parent === "root") {
				// A user restricted to some rows of the tree starts from the top-most rows they may see (Frappe's tree
				// view does the same).
				const own = (await this.userPermissions.allowed(companyId, userId, doctype)).ids.get(doctype);
				if (own) {
					qb.andWhere(`(${field} IS NULL OR NOT ${field} = ANY(CAST(:roots AS uuid[])))`, {
						roots: [...own],
					});
				} else qb.andWhere(`${field} IS NULL`);
			} else qb.andWhere(`${field} = :parent`, { parent: query.parent });
		}
		if (query.order === "name") qb.orderBy("row.name", "ASC").addOrderBy("row.id", "ASC");
		else {
			const direction = query.order === "oldest" ? "ASC" : "DESC";
			qb.orderBy("row.createdAt", direction).addOrderBy("row.id", direction);
		}
		const [rows, total] = await qb.skip(query.offset).take(query.limit).getManyAndCount();
		const named = await this.withNames(this.dataSource.manager, doctype, rows);
		await rule.computed?.(this.dataSource.manager, named);
		return { rows: named, total };
	}

	// A link picker's search: ids, names and the fields pickers filter by, read straight from the table. A search
	// offers only what the user's user permissions allow; `ids` (the names of saved values) is not filtered.
	async options(
		companyId: string,
		doctype: MasterDoctype,
		query: OptionsQuery,
		userId: string,
	): Promise<Row[]> {
		const rule = MASTER_RULES[doctype];
		const meta = this.dataSource.getMetadata(rule.entity);
		const fields = ["id", "name", ...OPTION_FIELDS].filter((field) => meta.findColumnWithPropertyName(field));
		const qb = this.dataSource
			.getRepository(rule.entity)
			.createQueryBuilder("row")
			.select(fields.map((field) => `row.${field}`))
			.where("row.companyId = :companyId", { companyId });
		if (query.ids) qb.andWhere("row.id IN (:...ids)", { ids: query.ids });
		else {
			if (query.q) qb.andWhere("row.name ILIKE :q", { q: likePattern(query.q) });
			await this.restrict(qb, companyId, doctype, userId);
		}
		return qb
			.orderBy("row.name", "ASC")
			.addOrderBy("row.id", "ASC")
			.skip(query.offset)
			.take(query.limit)
			.getMany();
	}

	private async restrict(
		qb: SelectQueryBuilder<Row>,
		companyId: string,
		doctype: MasterDoctype,
		userId: string,
	) {
		const filter = await this.userPermissions.masterFilter(companyId, userId, doctype);
		if (filter) qb.andWhere(filter.sql, filter.params);
	}

	// Refuses (403) a row or input the user's user permissions do not allow. `id` null: a row being created.
	private guard(companyId: string, userId: string, doctype: MasterDoctype, body: Row, id: string | null) {
		const rule = MASTER_RULES[doctype];
		const children = Object.fromEntries(
			Object.entries(rule.children ?? {}).map(([field, child]) => [field, child.entity]),
		);
		return this.userPermissions.assert(
			companyId,
			userId,
			doctype,
			async () => ({ entity: rule.entity, body, children }),
			{ id, parentField: rule.parentField },
		);
	}

	// One row with its child tables and link names. With a user, refused unless their user permissions allow it.
	async find(companyId: string, doctype: MasterDoctype, id: string, userId?: string): Promise<Row> {
		const m = this.dataSource.manager;
		const row = await m.findOne(MASTER_RULES[doctype].entity, { where: { companyId, id } });
		if (!row) throw new NotFoundException(`${doctype} not found`);
		await this.loadChildren(m, MASTER_RULES[doctype], row);
		if (userId) await this.guard(companyId, userId, doctype, row, id);
		const named = await this.withNames(m, doctype, [row]);
		await MASTER_RULES[doctype].computed?.(m, named);
		return named[0];
	}

	async create(companyId: string, doctype: MasterDoctype, body: unknown, actorId: string): Promise<Row> {
		const row = await this.write(companyId, async (m, company) => {
			const rule = MASTER_RULES[doctype];
			const input = this.parse(doctype, body);
			await this.withCustom(m, companyId, doctype, input, (body as Row | null)?.custom);
			await this.guard(companyId, actorId, doctype, input, null);
			await this.check(m, company, doctype, rule, input, undefined, actorId);
			const name = await this.uniqueName(m, companyId, doctype, rule, input, undefined);
			const saved = await m.save(
				rule.entity,
				m.create(rule.entity, { ...this.columns(m, rule.entity, input), companyId, name }),
			);
			await this.saveChildren(m, rule, saved, input);
			await rule.afterSave?.({ m, company, actorId }, saved, input);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "create",
				entityType: doctype,
				entityId: saved.id,
			});
			return saved;
		});
		const created = await this.find(companyId, doctype, row.id);
		await this.notify(companyId, doctype, actorId, ["New"], created);
		return created;
	}

	async update(
		companyId: string,
		doctype: MasterDoctype,
		id: string,
		body: unknown,
		actorId: string,
	): Promise<Row> {
		const before = await this.find(companyId, doctype, id);
		await this.write(companyId, async (m, company) => {
			const rule = MASTER_RULES[doctype];
			const existing = await this.lockRow(m, rule, companyId, doctype, id);
			// An update is a patch over the saved row: fields left out keep their values.
			const saved = JSON.parse(JSON.stringify(await this.loadChildren(m, rule, { ...existing }))) as Row;
			await this.guard(companyId, actorId, doctype, saved, id);
			if (rule.nameField) saved[rule.nameField] = existing.name;
			const input = this.parse(doctype, { ...saved, ...(body as Row) });
			const custom = { ...existing.custom, ...(body as Row | null)?.custom };
			await this.withCustom(m, companyId, doctype, input, custom);
			await this.guard(companyId, actorId, doctype, input, id);
			for (const field of rule.fixed ?? []) input[field] = existing[field];
			await this.check(m, company, doctype, rule, input, existing, actorId);
			const name = await this.uniqueName(m, companyId, doctype, rule, input, existing);
			Object.assign(existing, this.columns(m, rule.entity, input), { name });
			const row = await m.save(rule.entity, existing);
			await this.saveChildren(m, rule, row, input);
			await rule.afterSave?.({ m, company, existing, actorId }, row, input);
			await this.audit.record(m, { companyId, actorId, action: "update", entityType: doctype, entityId: id });
		});
		const after = await this.find(companyId, doctype, id);
		await this.notify(companyId, doctype, actorId, ["Save"], after, before);
		return after;
	}

	// Masters keep no creator column: the owner is the actor of the audit log's create entry.
	private async notify(
		companyId: string,
		doctype: MasterDoctype,
		actorId: string,
		events: NotificationEvent[],
		body: Row,
		before?: Row,
	) {
		const created = before
			? await this.dataSource.manager.findOneBy(AuditLog, {
					companyId,
					entityType: doctype,
					entityId: body.id as string,
					action: "create",
				})
			: null;
		await this.notifications.fire({
			companyId,
			actorId,
			doctype,
			events,
			id: body.id as string,
			name: body.name as string,
			owner: before ? (created?.actorId ?? null) : actorId,
			body,
			before,
		});
	}

	remove(companyId: string, doctype: MasterDoctype, id: string, actorId: string): Promise<void> {
		return this.write(companyId, async (m) => {
			const rule = MASTER_RULES[doctype];
			const existing = await this.lockRow(m, rule, companyId, doctype, id);
			await this.guard(companyId, actorId, doctype, await this.loadChildren(m, rule, { ...existing }), id);
			await rule.beforeDelete?.(m, existing);
			try {
				await m.delete(rule.entity, { id });
			} catch (error) {
				const linked = this.linkedTable(error);
				if (!linked) throw error;
				throw new BusinessRuleException(
					`Cannot delete ${doctype} ${existing.name}: it is linked with ${linked}`,
				);
			}
			await this.audit.record(m, { companyId, actorId, action: "delete", entityType: doctype, entityId: id });
		});
	}

	// Master writes in one company run one at a time, so link and uniqueness checks cannot race each other.
	// ponytail: one lock per company. Masters change rarely; split the lock per doctype if that ever shows up.
	private write<T>(companyId: string, run: (m: EntityManager, company: Company) => Promise<T>): Promise<T> {
		return this.dataSource.transaction(async (m) => {
			await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`masters:${companyId}`]);
			return run(m, await m.findOneByOrFail(Company, { id: companyId }));
		});
	}

	// Puts the cleaned custom values on the input, and refuses empty fields Customize Form made mandatory.
	private async withCustom(
		m: EntityManager,
		companyId: string,
		doctype: MasterDoctype,
		input: Row,
		values: unknown,
	) {
		input.custom = await this.customization.values(m, companyId, doctype, values);
		await this.customization.assertStandardMandatory(m, companyId, doctype, input);
	}

	private parse(doctype: MasterDoctype, body: unknown): Row {
		const result = masterSchemas[doctype].safeParse(body);
		if (!result.success) throw validationError(result.error.issues);
		return result.data as Row;
	}

	private async lockRow(m: EntityManager, rule: MasterRule, companyId: string, doctype: string, id: string) {
		const row = await m.findOne(rule.entity, {
			where: { companyId, id },
			lock: { mode: "pessimistic_write" },
		});
		if (!row) throw new NotFoundException(`${doctype} not found`);
		return row;
	}

	// The row's name from its input, unique in the company. A changed name renames the row.
	private async uniqueName(
		m: EntityManager,
		companyId: string,
		doctype: MasterDoctype,
		rule: MasterRule,
		input: Row,
		existing: Row | undefined,
	): Promise<string> {
		// A master named from a series keeps the name it got when it was made.
		const name = rule.series
			? (existing?.name ??
				(await this.naming.next(m, companyId, `${rule.series}-${new Date().getUTCFullYear()}`)))
			: rule.name(input, existing);
		const where = { companyId, name, ...(existing ? { id: Not(existing.id) } : {}) };
		if (await m.exists(rule.entity, { where })) {
			throw new BusinessRuleException(`${doctype} ${name} already exists`);
		}
		return name;
	}

	// The input's fields that are columns of the table. Amounts become Decimals for numeric columns.
	private columns(m: EntityManager, entity: EntityTarget<Row>, input: Row): Row {
		const out: Row = {};
		for (const column of m.getRepository(entity).metadata.columns) {
			const key = column.propertyName;
			if (
				key in input &&
				!["id", "companyId", "parentId", "idx", "name", "createdAt", "updatedAt"].includes(key)
			) {
				const value = input[key];
				out[key] = column.type === "numeric" && typeof value === "string" ? new Decimal(value) : value;
			}
		}
		return out;
	}

	// Puts each child table's rows on the row, in order, without their bookkeeping columns.
	private async loadChildren(m: EntityManager, rule: MasterRule, row: Row): Promise<Row> {
		for (const [field, child] of Object.entries(rule.children ?? {})) {
			const rows = await m.find(child.entity, {
				where: { companyId: row.companyId, parentId: row.id },
				order: { idx: "ASC" },
			});
			// The child row as the form sees it: its fields, without the bookkeeping columns (and its id, unless other
			// records link to the row).
			row[field] = rows.map((line) => {
				const out: Row = { ...line };
				for (const key of ["companyId", "parentId", "idx", ...(child.keepIds ? [] : ["id"])]) delete out[key];
				return out;
			});
		}
		return row;
	}

	// Replaces the child rows with the input's. Rows that keep their ids are updated in place, so links to them hold;
	// a removed row that something links to cannot be removed.
	private async saveChildren(m: EntityManager, rule: MasterRule, row: Row, input: Row) {
		for (const [field, child] of Object.entries(rule.children ?? {})) {
			if (child.keepIds) {
				await this.saveKeptChildren(m, child.entity, row, input[field] as Row[]);
				continue;
			}
			await m.delete(child.entity, { companyId: row.companyId, parentId: row.id });
			const rows = (input[field] as Row[]).map((line, index) => ({
				...this.columns(m, child.entity, line),
				companyId: row.companyId,
				parentId: row.id,
				idx: index + 1,
			}));
			if (rows.length) await m.insert(child.entity, rows);
		}
	}

	private async saveKeptChildren(m: EntityManager, entity: EntityTarget<Row>, row: Row, lines: Row[]) {
		const where = { companyId: row.companyId, parentId: row.id };
		const saved = new Set((await m.find(entity, { where })).map((line) => line.id as string));
		const kept = new Set(lines.map((line) => line.id).filter((id) => saved.has(id)));
		const removed = [...saved].filter((id) => !kept.has(id));
		if (removed.length) await m.delete(entity, { ...where, id: In(removed) });
		for (const [index, line] of lines.entries()) {
			const values = { ...this.columns(m, entity, line), ...where, idx: index + 1 };
			if (kept.has(line.id)) await m.update(entity, { id: line.id }, values);
			else await m.insert(entity, values);
		}
	}

	private async check(
		m: EntityManager,
		company: Company,
		doctype: MasterDoctype,
		rule: MasterRule,
		input: Row,
		existing: Row | undefined,
		actorId?: string,
	) {
		const companyId = company.id;
		const mustExist = async (target: MasterDoctype, id: unknown, label: string) => {
			if (id && !(await m.exists(MASTER_RULES[target].entity, { where: { companyId, id: id as string } }))) {
				throw new BusinessRuleException(`${label}: ${target} does not exist`);
			}
		};
		for (const [field, target] of Object.entries(rule.links ?? {})) {
			await mustExist(target, input[field], field);
		}
		for (const [list, child] of Object.entries(rule.children ?? {})) {
			for (const [index, line] of (input[list] as Row[]).entries()) {
				for (const [field, target] of Object.entries(child.links ?? {})) {
					await mustExist(target, line[field], `Row ${index + 1}`);
				}
			}
		}
		if (rule.parentField) await this.checkParent(m, companyId, doctype, rule, input, existing);
		await rule.validate?.({ m, company, existing, actorId }, input);
	}

	// A tree row's parent is a group in the same company, and not the row itself or one of its descendants. A group
	// with children stays a group. Roots (seeded at registration) keep no parent.
	private async checkParent(
		m: EntityManager,
		companyId: string,
		doctype: MasterDoctype,
		rule: MasterRule,
		input: Row,
		existing: Row | undefined,
	) {
		const field = rule.parentField as string;
		const parentId = input[field] as string | null;
		if (!parentId) {
			if (existing && !existing[field]) return;
			throw new BusinessRuleException(`Please enter the parent ${doctype}`);
		}
		const parent = await m.findOne(rule.entity, { where: { companyId, id: parentId } });
		if (!parent) throw new BusinessRuleException(`Parent ${doctype} does not exist`);
		if (!parent.isGroup) throw new BusinessRuleException(`Parent ${doctype} ${parent.name} must be a group`);
		if (!existing) return;
		const table = m.getRepository(rule.entity).metadata.tableName;
		const [loop] = await m.query(
			`WITH RECURSIVE below AS (
				SELECT id FROM "${table}" WHERE id = $1
				UNION SELECT c.id FROM "${table}" c JOIN below b ON c."${field}" = b.id
			) SELECT EXISTS (SELECT 1 FROM below WHERE id = $2) AS found`,
			[existing.id, parentId],
		);
		if (loop.found) {
			throw new BusinessRuleException(`${doctype} ${existing.name} cannot be its own parent or descendant`);
		}
		if (
			existing.isGroup &&
			!input.isGroup &&
			(await m.exists(rule.entity, { where: { [field]: existing.id } }))
		) {
			throw new BusinessRuleException(`${doctype} with child nodes cannot be converted to ledger`);
		}
	}

	// Adds each link's name beside its id: parentAccountId -> parentAccount.
	private async withNames(m: EntityManager, doctype: MasterDoctype, rows: Row[]): Promise<Row[]> {
		const rule = MASTER_RULES[doctype];
		const links: [string, MasterDoctype][] = Object.entries(rule.links ?? {});
		if (rule.parentField) links.push([rule.parentField, doctype]);
		for (const [field, target] of links) {
			const ids = [...new Set(rows.map((row) => row[field]).filter(Boolean))];
			const linked = ids.length ? await m.find(MASTER_RULES[target].entity, { where: { id: In(ids) } }) : [];
			const names = new Map(linked.map((row) => [row.id, row.name]));
			for (const row of rows) row[field.replace(/Id$/, "")] = names.get(row[field]) ?? null;
		}
		return rows;
	}

	// The label of the table a foreign key violation came from, or null for any other error.
	private linkedTable(error: unknown): string | null {
		if (!(error instanceof QueryFailedError)) return null;
		const driver = error.driverError as { code?: string; table?: string };
		// 23001: ON DELETE RESTRICT; 23503: any other foreign key violation.
		if (driver.code !== "23001" && driver.code !== "23503") return null;
		const table = driver.table ?? "";
		for (const [doctype, rule] of Object.entries(MASTER_RULES)) {
			const tables = [rule.entity, ...Object.values(rule.children ?? {}).map((child) => child.entity)].map(
				(entity) => this.dataSource.getMetadata(entity).tableName,
			);
			if (tables.includes(table)) return doctype;
		}
		return OTHER_TABLES[table] ?? table;
	}
}
