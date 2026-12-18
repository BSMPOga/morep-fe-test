import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { DataSource, EntityTarget, In, IsNull, LessThan } from "typeorm";
import { env } from "../../config/env";
import {
	conditionHolds,
	customSlug,
	documentPayloadSchemas,
	MASTER_DOCTYPES,
	renderTemplate,
	type MasterDoctype,
	type NotificationEvent,
	type NotificationLogRow,
	type Resource,
	type WorkflowOperator,
} from "../../shared";
import { CustomDocType } from "../customization/entities/customization.entity";
import { DocumentHandlersService } from "../documents/document-handlers.service";
import { DOCUMENT_TABLES } from "../documents/document-tables.registry";
import { MailService } from "../mail/mail.service";
import { Document } from "../platform/entities/document.entity";
import { UserRole } from "../roles/entities/user-role.entity";
import { PermissionsService } from "../roles/permissions.service";
import { UserPermissionsService } from "../roles/user-permissions.service";
import { MASTER_RULES } from "../setup/master-rules";
import { User } from "../users/entities/user.entity";
import { Notification, NotificationLog, NotificationRecipient } from "./entities/notification.entity";

// Bodies differ per doctype.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

// A change to one record: what happened, and its body after (and before, for a save).
export interface Fired {
	companyId: string;
	actorId: string | null;
	doctype: string;
	events: NotificationEvent[];
	id: string;
	name: string;
	owner: string | null;
	body: Row;
	before?: Row | null;
}

type Kind = "master" | "document" | "custom";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isMaster = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;
const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
const shift = (date: string, days: number) =>
	new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
// The body with custom values also under `custom.<field>`, for conditions, watched fields and recipient fields.
const flat = (body: Row): Row => ({
	...body,
	...Object.fromEntries(
		Object.entries((body.custom as Row | undefined) ?? {}).map(([k, v]) => [`custom.${k}`, v]),
	),
});
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Notifications (docs/modules/notifications.md): matches a change against the company's notifications, works out
// who may hear of it, and emails them or writes their bell entries. Never throws into the change that fired it.
@Injectable()
export class NotificationsService {
	private readonly logger = new Logger(NotificationsService.name);
	private masterOf?: Map<unknown, MasterDoctype>;

	constructor(
		private readonly dataSource: DataSource,
		private readonly moduleRef: ModuleRef,
		private readonly mail: MailService,
		private readonly permissions: PermissionsService,
		private readonly userPermissions: UserPermissionsService,
	) {}

	async fire(fired: Fired): Promise<void> {
		try {
			const events = [...fired.events, ...(fired.before ? (["Value Change"] as const) : [])];
			const notifications = await this.dataSource.manager.findBy(Notification, {
				companyId: fired.companyId,
				documentType: fired.doctype,
				enabled: true,
				event: In(events),
			});
			if (!notifications.length) return;
			const body = await this.withNames(fired.doctype, fired.body);
			const after = flat(body);
			const before = fired.before ? flat(fired.before) : null;
			for (const notification of notifications) {
				if (notification.event === "Value Change") {
					const field = notification.valueChanged ?? "";
					if (!before || same(before[field], after[field])) continue;
				}
				await this.deliver(notification, fired, body);
			}
		} catch (error) {
			this.logger.error(`Notifications for ${fired.doctype} ${fired.name} failed: ${String(error)}`);
		}
	}

	// The daily run of date notifications: records whose date field is `days` after (Days Before) or before (Days
	// After) `date`, not cancelled. Each notification runs once per day.
	async daily(companyId: string, date: string): Promise<void> {
		const m = this.dataSource.manager;
		const due = await m.find(Notification, {
			where: [
				{ companyId, enabled: true, event: In(["Days Before", "Days After"]), lastRunOn: IsNull() },
				{ companyId, enabled: true, event: In(["Days Before", "Days After"]), lastRunOn: LessThan(date) },
			],
		});
		for (const notification of due) {
			const target = shift(
				date,
				notification.event === "Days Before" ? notification.days : -notification.days,
			);
			try {
				for (const record of await this.dated(companyId, notification, target)) {
					await this.deliver(
						notification,
						record,
						await this.withNames(notification.documentType, record.body),
					);
				}
			} catch (error) {
				this.logger.error(`Date notification ${notification.name} failed: ${String(error)}`);
			}
			await m.update(Notification, { id: notification.id }, { lastRunOn: date });
		}
	}

	// Companies with date notifications not yet run on `date`, for the scheduler.
	async companiesDue(date: string): Promise<string[]> {
		const rows: { companyId: string }[] = await this.dataSource.query(
			`SELECT DISTINCT "companyId" FROM notifications WHERE enabled AND event IN ('Days Before', 'Days After')
			 AND ("lastRunOn" IS NULL OR "lastRunOn" < $1)`,
			[date],
		);
		return rows.map((row) => row.companyId);
	}

	async bell(companyId: string, userId: string): Promise<{ rows: NotificationLogRow[]; unread: number }> {
		const repo = this.dataSource.getRepository(NotificationLog);
		const [rows, unread] = await Promise.all([
			repo.find({ where: { companyId, forUserId: userId }, order: { createdAt: "DESC" }, take: 50 }),
			repo.countBy({ companyId, forUserId: userId, read: false }),
		]);
		return {
			rows: rows.map((row) => ({
				id: row.id,
				subject: row.subject,
				message: row.message,
				documentType: row.documentType,
				documentName: row.documentName,
				path: this.path({ doctype: row.documentType, id: row.documentId, name: row.documentName }),
				read: row.read,
				createdAt: row.createdAt.toISOString(),
			})),
			unread,
		};
	}

	async markRead(companyId: string, userId: string, id: string | null): Promise<void> {
		const where = { companyId, forUserId: userId, ...(id ? { id } : { read: false }) };
		if (id && (!UUID.test(id) || !(await this.dataSource.manager.existsBy(NotificationLog, where)))) {
			throw new NotFoundException("Notification not found");
		}
		await this.dataSource.manager.update(NotificationLog, where, { read: true });
	}

	private async deliver(notification: Notification, fired: Omit<Fired, "events">, body: Row) {
		const values = flat(body);
		const condition = {
			conditionField: notification.conditionField,
			conditionOperator: notification.conditionOperator as WorkflowOperator | null,
			conditionValue: notification.conditionValue,
		};
		if (!conditionHolds(condition, values)) return;
		const { users, emails } = await this.recipients(notification, fired, values);
		const context = { doc: { ...body, name: fired.name }, doctype: fired.doctype };
		const subject = renderTemplate(notification.subject, context);
		const message = notification.message ? renderTemplate(notification.message, context) : null;
		if (notification.channel === "System Notification") {
			if (users.length) {
				await this.dataSource.manager.insert(
					NotificationLog,
					users.map((user) => ({
						companyId: fired.companyId,
						forUserId: user.id,
						fromUserId: fired.actorId,
						subject,
						message,
						documentType: fired.doctype,
						documentName: fired.name,
						documentId: fired.id,
					})),
				);
			}
			return;
		}
		const link = `${env.FRONTEND_URL}${this.path(fired)}`;
		const html =
			(notification.message
				? renderTemplate(notification.message, context, escape)
				: escape(subject)
			).replace(/\n/g, "<br>") +
			`<p><a href="${escape(link)}">Open ${escape(`${fired.doctype} ${fired.name}`)}</a></p>`;
		const text = `${message ?? subject}\n\nOpen it: ${link}\n`;
		for (const to of [...new Set([...users.map((user) => user.email), ...emails])]) {
			await this.mail.send({ to, subject, html, text });
		}
	}

	// The users (who may read the record) and plain addresses a notification's recipient rows name.
	private async recipients(notification: Notification, fired: Omit<Fired, "events">, values: Row) {
		const m = this.dataSource.manager;
		const rows = await m.findBy(NotificationRecipient, {
			companyId: fired.companyId,
			parentId: notification.id,
		});
		const ids = new Set<string>();
		const addresses = new Set<string>();
		const named = (value: unknown) => {
			const text = typeof value === "string" ? value.trim() : "";
			if (UUID.test(text)) ids.add(text);
			else if (text.includes("@")) addresses.add(text.toLowerCase());
		};
		for (const row of rows) {
			if (row.receiverByField)
				named(row.receiverByField === "owner" ? fired.owner : values[row.receiverByField]);
			if (row.email) named(row.email);
			if (row.receiverByRoleId) {
				const members = await m.findBy(UserRole, {
					companyId: fired.companyId,
					roleId: row.receiverByRoleId,
				});
				for (const member of members) ids.add(member.userId);
			}
		}
		// Members of the company (docs/modules/multi-company.md), by id or by address.
		const found =
			ids.size || addresses.size
				? await m
						.createQueryBuilder(User, "u")
						.where(
							`EXISTS (SELECT 1 FROM user_roles ur WHERE ur."userId" = u.id AND ur."companyId" = :companyId)`,
							{
								companyId: fired.companyId,
							},
						)
						.andWhere("(u.id IN (:...ids) OR u.email IN (:...addresses))", {
							ids: ids.size ? [...ids] : [null],
							addresses: addresses.size ? [...addresses] : [""],
						})
						.getMany()
				: [];
		const users: User[] = [];
		for (const user of found) {
			addresses.delete(user.email.toLowerCase());
			if (user.emailVerifiedAt && (await this.mayRead(fired, user.id))) users.push(user);
		}
		// Plain addresses are emailed as given; the bell needs a user.
		return { users, emails: [...addresses] };
	}

	// The doctype's module read permission and the user's user permissions on this record.
	private async mayRead(fired: Omit<Fired, "events">, userId: string): Promise<boolean> {
		const { companyId, doctype } = fired;
		try {
			const [kind, resource] = await this.kindOf(companyId, doctype);
			await this.permissions.assert(companyId, userId, resource, "read");
			if (kind === "master") {
				await this.userPermissions.assert(
					companyId,
					userId,
					doctype,
					async () => ({ entity: MASTER_RULES[doctype as MasterDoctype].entity, body: fired.body }),
					{ id: fired.id },
				);
				return true;
			}
			const header = DOCUMENT_TABLES[doctype]?.header;
			return (await this.userPermissions.visible(companyId, userId, doctype, header, [fired.id])).size > 0;
		} catch {
			return false;
		}
	}

	private async kindOf(companyId: string, doctype: string): Promise<[Kind, Resource]> {
		if (isMaster(doctype)) return ["master", MASTER_DOCTYPES[doctype].resource];
		if (doctype in documentPayloadSchemas) {
			const spec = this.moduleRef.get(DocumentHandlersService, { strict: false }).spec(doctype);
			if (spec) return ["document", spec.module];
		}
		const custom = await this.dataSource.manager.findOneByOrFail(CustomDocType, { companyId, name: doctype });
		return ["custom", custom.module];
	}

	private path(fired: Pick<Fired, "doctype" | "id" | "name">) {
		const slug = fired.doctype.toLowerCase().replace(/\s+/g, "-");
		if (isMaster(fired.doctype)) return `/desk/${MASTER_DOCTYPES[fired.doctype].slug}/${fired.id}`;
		if (fired.doctype in documentPayloadSchemas) return `/desk/${slug}/${encodeURIComponent(fired.name)}`;
		return `/desk/custom/${customSlug(fired.doctype)}/${encodeURIComponent(fired.name)}`;
	}

	// The records a date notification is due for: the date field (a column, or `custom.<field>`) equal to `target`.
	private async dated(companyId: string, notification: Notification, target: string) {
		const doctype = notification.documentType;
		const field = notification.dateField ?? "";
		const custom = field.startsWith("custom.") ? field.slice("custom.".length) : null;
		const entity: EntityTarget<Row> | undefined = isMaster(doctype)
			? MASTER_RULES[doctype].entity
			: DOCUMENT_TABLES[doctype]?.header;
		if (!entity) {
			// A custom DocType: its fields are in the payload.
			const docs = await this.dataSource
				.getRepository(Document)
				.createQueryBuilder("d")
				.where("d.companyId = :companyId AND d.doctype = :doctype AND d.docstatus < 2", {
					companyId,
					doctype,
				})
				.andWhere("d.payload ->> :field = :target", { field, target })
				.getMany();
			return docs.map((doc) => ({ ...this.recordOf(companyId, doctype, doc), body: doc.payload ?? {} }));
		}
		const meta = this.dataSource.getMetadata(entity);
		const column = custom ? null : meta.findColumnWithPropertyName(field);
		if (!custom && !column) throw new Error(`${doctype} has no field ${field}`);
		const qb = this.dataSource
			.getRepository(entity)
			.createQueryBuilder("h")
			.where("h.companyId = :companyId", { companyId })
			.andWhere(
				custom ? "h.custom ->> :custom = :target" : `CAST(h."${column!.databaseName}" AS date) = :target`,
				{
					custom,
					target,
				},
			);
		if (isMaster(doctype)) {
			return (await qb.getMany()).map((row) => ({
				companyId,
				actorId: null,
				doctype,
				id: row.id as string,
				name: row.name as string,
				owner: null,
				body: row,
			}));
		}
		const rows = await qb.innerJoin(Document, "d", "d.id = h.id AND d.docstatus < 2").getMany();
		const docs = rows.length
			? await this.dataSource.manager.findBy(Document, { id: In(rows.map((row) => row.id as string)) })
			: [];
		const byId = new Map(docs.map((doc) => [doc.id, doc]));
		return rows.map((row) => ({
			...this.recordOf(companyId, doctype, byId.get(row.id) as Document),
			body: row,
		}));
	}

	private recordOf(companyId: string, doctype: string, doc: Document) {
		return {
			companyId,
			actorId: null,
			doctype,
			id: doc.id,
			name: doc.name,
			owner: doc.createdById,
			body: {},
		};
	}

	// Each master link's record name beside its id (customer for customerId), where the body has none.
	private async withNames(doctype: string, body: Row): Promise<Row> {
		const entity = isMaster(doctype) ? MASTER_RULES[doctype].entity : DOCUMENT_TABLES[doctype]?.header;
		if (!entity) return body;
		this.masterOf ??= new Map(
			Object.entries(MASTER_RULES).map(([name, rule]) => [rule.entity, name as MasterDoctype]),
		);
		const out = { ...body };
		for (const relation of this.dataSource.getMetadata(entity).manyToOneRelations) {
			const target = this.masterOf.get(relation.inverseEntityMetadata.target);
			const property = relation.joinColumns[0]?.propertyName ?? "";
			const key = property.replace(/Id$/, "");
			const id = out[property];
			if (!target || key === property || out[key] !== undefined || typeof id !== "string" || !UUID.test(id))
				continue;
			const row = await this.dataSource.manager.findOne(MASTER_RULES[target].entity, {
				select: { id: true, name: true },
				where: { id },
			});
			out[key] = row?.name ?? null;
		}
		return out;
	}
}
