import { BusinessRuleException } from "../../common/errors";
import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { likePattern, type DocumentPageQuery } from "../../shared";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { AuditService } from "./audit.service";
import { Document } from "./entities/document.entity";

export const DocStatus = { Draft: 0, Submitted: 1, Cancelled: 2 } as const;

// What a document posts when it is submitted, and how that is undone when it is cancelled.
// Both run inside the lifecycle transaction, so a failure leaves the document where it was.
export interface DocumentHandler {
	onSubmit(manager: EntityManager, doc: Document): Promise<void>;
	onCancel(manager: EntityManager, doc: Document): Promise<void>;
}

// Where a doctype keeps its body when it has typed tables instead of the `payload` column (the buying documents).
// All three run inside the lifecycle's transaction.
export interface DocumentStore {
	// Validates the body and writes it for a draft.
	save(manager: EntityManager, doc: Document, body: unknown): Promise<void>;
	// The body as saved, with computed fields. Null before the first save.
	load(manager: EntityManager, doc: Document): Promise<Record<string, unknown> | null>;
	// Copies a cancelled document's body to its amendment.
	copy(manager: EntityManager, from: Document, to: Document): Promise<void>;
}

// A SQL condition on the documents' alias `d`, with its named parameters.
export interface ListCondition {
	sql: string;
	params: Record<string, unknown>;
}

// Draft -> submit -> cancel -> amend. The document's name is its voucher number in the ledgers.
@Injectable()
export class DocumentLifecycleService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly naming: NamingSeriesService,
		private readonly audit: AuditService,
	) {}

	// `series` is the name prefix, such as "PUR-ORD"; the doctype itself when none is given. `body`, with a store, is
	// saved as the new draft's body (a document made from another).
	async create(
		companyId: string,
		doctype: string,
		actorId?: string,
		options: { series?: string; store?: DocumentStore; body?: unknown } = {},
	): Promise<Document> {
		return this.dataSource.transaction(async (m) => {
			const year = new Date().getUTCFullYear();
			const name = await this.naming.next(m, companyId, `${options.series ?? doctype}-${year}`);
			const doc = await m.save(
				Document,
				m.create(Document, { companyId, doctype, name, createdById: actorId ?? null }),
			);
			if (options.store && options.body !== undefined) await options.store.save(m, doc, options.body);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "create",
				entityType: doctype,
				entityId: name,
			});
			return doc;
		});
	}

	// Saves the body of a draft. Submitted and cancelled documents cannot change.
	async saveDraft(
		companyId: string,
		doctype: string,
		name: string,
		payload: Record<string, unknown>,
		actorId?: string,
		store?: DocumentStore,
	): Promise<Document> {
		return this.dataSource.transaction(async (m) => {
			const doc = await this.lock(m, companyId, doctype, name);
			if (doc.docstatus !== DocStatus.Draft) {
				throw new BusinessRuleException(`${doctype} ${name} is not a draft and cannot be changed`);
			}
			if (store) await store.save(m, doc, payload);
			else doc.payload = payload;
			await m.save(Document, doc);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "update",
				entityType: doctype,
				entityId: name,
			});
			return doc;
		});
	}

	async submit(companyId: string, doctype: string, name: string, handler: DocumentHandler, actorId?: string) {
		return this.dataSource.transaction(async (m) => {
			const doc = await this.lock(m, companyId, doctype, name);
			if (doc.docstatus !== DocStatus.Draft) {
				throw new BusinessRuleException(`${doctype} ${name} is not a draft and cannot be submitted`);
			}
			await handler.onSubmit(m, doc);
			doc.docstatus = DocStatus.Submitted;
			await m.save(Document, doc);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "submit",
				entityType: doctype,
				entityId: name,
			});
			return doc;
		});
	}

	async cancel(companyId: string, doctype: string, name: string, handler: DocumentHandler, actorId?: string) {
		return this.dataSource.transaction(async (m) => {
			const doc = await this.lock(m, companyId, doctype, name);
			if (doc.docstatus !== DocStatus.Submitted) {
				throw new BusinessRuleException(`${doctype} ${name} is not submitted and cannot be cancelled`);
			}
			await handler.onCancel(m, doc);
			doc.docstatus = DocStatus.Cancelled;
			await m.save(Document, doc);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "cancel",
				entityType: doctype,
				entityId: name,
			});
			return doc;
		});
	}

	// Creates a new draft from a cancelled document, named <name>-1, <name>-2, and so on.
	async amend(
		companyId: string,
		doctype: string,
		name: string,
		actorId?: string,
		store?: DocumentStore,
	): Promise<Document> {
		return this.dataSource.transaction(async (m) => {
			const original = await this.lock(m, companyId, doctype, name);
			if (original.docstatus !== DocStatus.Cancelled) {
				throw new BusinessRuleException(`Only a cancelled ${doctype} can be amended`);
			}
			let suffix = 1;
			while (await m.exists(Document, { where: { companyId, doctype, name: `${name}-${suffix}` } })) {
				suffix += 1;
			}
			const amendedName = `${name}-${suffix}`;
			const doc = await m.save(
				Document,
				m.create(Document, {
					companyId,
					doctype,
					name: amendedName,
					amendedFrom: name,
					payload: original.payload,
					// An amendment is a new document: its maker owns it, and it starts in the workflow's first state.
					createdById: actorId ?? null,
				}),
			);
			if (store) await store.copy(m, original, doc);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "amend",
				entityType: doctype,
				entityId: amendedName,
				changes: { amendedFrom: name },
			});
			return doc;
		});
	}

	// Newest first. The caller asks for at most 2500 rows, the largest page the list screen offers. `where` is an
	// extra condition on the alias `d` (the user's user permissions).
	list(companyId: string, doctype: string, limit: number, where?: ListCondition | null): Promise<Document[]> {
		return this.query(companyId, doctype, where)
			.orderBy("d.createdAt", "DESC")
			.take(Math.min(Math.max(limit, 1), 2500))
			.getMany();
	}

	// One page and the count of every match, for the list screen. The id breaks ties, so pages never overlap.
	page(
		companyId: string,
		doctype: string,
		query: DocumentPageQuery,
		where?: ListCondition | null,
	): Promise<[Document[], number]> {
		const direction = query.order === "oldest" ? "ASC" : "DESC";
		const qb = this.query(companyId, doctype, where);
		if (query.name) qb.andWhere("d.name ILIKE :name", { name: likePattern(query.name) });
		if (query.docstatus !== undefined)
			qb.andWhere("d.docstatus = :docstatus", { docstatus: query.docstatus });
		if (query.ids) qb.andWhere("d.id IN (:...ids)", { ids: query.ids });
		return qb
			.orderBy("d.createdAt", direction)
			.addOrderBy("d.id", direction)
			.skip(query.offset)
			.take(query.limit)
			.getManyAndCount();
	}

	private query(companyId: string, doctype: string, where?: ListCondition | null) {
		const qb = this.dataSource
			.getRepository(Document)
			.createQueryBuilder("d")
			.where("d.companyId = :companyId AND d.doctype = :doctype", { companyId, doctype });
		if (where) qb.andWhere(where.sql, where.params);
		return qb;
	}

	async find(companyId: string, doctype: string, name: string): Promise<Document> {
		const doc = await this.dataSource
			.getRepository(Document)
			.findOne({ where: { companyId, doctype, name } });
		if (!doc) {
			throw new NotFoundException(`${doctype} ${name} not found`);
		}
		return doc;
	}

	// Row lock, so two submits or a submit and a cancel of the same document cannot interleave.
	private async lock(m: EntityManager, companyId: string, doctype: string, name: string): Promise<Document> {
		const doc = await m.findOne(Document, {
			where: { companyId, doctype, name },
			lock: { mode: "pessimistic_write" },
		});
		if (!doc) {
			throw new NotFoundException(`${doctype} ${name} not found`);
		}
		return doc;
	}
}
