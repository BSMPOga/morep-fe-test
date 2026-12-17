import { BusinessRuleException, validationError } from "../../common/errors";
import {
	Body,
	Controller,
	Get,
	HttpCode,
	NotFoundException,
	Param,
	Post,
	Put,
	Query,
	StreamableFile,
	UseGuards,
} from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { DataSource } from "typeorm";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { PermissionsService } from "../roles/permissions.service";
import { UserPermissionsService } from "../roles/user-permissions.service";
import { DocumentLifecycleService } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { DocumentHandlersService, DoctypeSpec, MakeFromOptions } from "./document-handlers.service";
import { DOCUMENT_TABLES } from "./document-tables.registry";
import { PrintService } from "./print.service";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import {
	documentPageQuerySchema,
	workflowApplySchema,
	type DocumentPageQuery,
	type NotificationEvent,
} from "../../shared";
import { BodyLoader, WorkflowService } from "../workflow/workflow.service";
import { CustomizationService } from "../customization/customization.service";
import { NotificationsService } from "../notifications/notifications.service";

// Every route works on the caller's company only. A document of another company is a 404. Each action needs the
// matching permission on the doctype's module: read, create (draft or amend), write (edit a draft), submit, cancel.
// A doctype with typed tables returns its body as `payload` all the same. The user's user permissions filter the
// lists (header links) and refuse (403) any other route on a document they do not allow (header and child rows).
// Standard doctypes keep custom field values in the body's `custom`; a custom DocType's records keep their body in
// `payload` (docs/modules/customization.md). Mandatory custom fields are checked on save, submit and workflow actions.
@Controller("documents")
@UseGuards(AuthGuard, PermissionsGuard)
export class DocumentsController {
	constructor(
		private readonly cls: ClsService,
		private readonly dataSource: DataSource,
		private readonly lifecycle: DocumentLifecycleService,
		private readonly permissions: PermissionsService,
		private readonly handlers: DocumentHandlersService,
		private readonly print: PrintService,
		private readonly workflow: WorkflowService,
		private readonly userPermissions: UserPermissionsService,
		private readonly customization: CustomizationService,
		private readonly notifications: NotificationsService,
	) {}

	@Post(":doctype")
	@HttpCode(200)
	async create(@Param("doctype") doctype: string) {
		const spec = await this.authorize(doctype, "create");
		return this.lifecycle.create(this.companyId(), doctype, this.actorId(), { series: spec.series });
	}

	@Get(":doctype")
	async list(@Param("doctype") doctype: string, @Query("limit") limit?: string) {
		const spec = await this.authorize(doctype, "read");
		const docs = await this.lifecycle.list(
			this.companyId(),
			doctype,
			Number(limit) || 20,
			await this.filter(doctype),
		);
		return this.withStates(doctype, docs, spec.summaries ? await spec.summaries(docs) : docs);
	}

	// The list screen's route: one page, filtered and sorted in the database, with the count of every match.
	// Document names come from naming series, so no document is called "page".
	@Get(":doctype/page")
	async page(
		@Param("doctype") doctype: string,
		@Query(new ZodPipe(documentPageQuerySchema)) query: DocumentPageQuery,
	) {
		const spec = await this.authorize(doctype, "read");
		const [docs, total] = await this.lifecycle.page(
			this.companyId(),
			doctype,
			query,
			await this.filter(doctype),
		);
		return {
			rows: await this.withStates(doctype, docs, spec.summaries ? await spec.summaries(docs) : docs),
			total,
		};
	}

	// The document's workflow state, the actions the user can take and whether they may edit it.
	@Get(":doctype/:name/workflow")
	async workflowInfo(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "read");
		const doc = await this.allowed(doctype, spec, name);
		return this.workflow.info(this.companyId(), this.actorId(), doctype, doc, this.loader(spec));
	}

	// Applies a workflow action. The transition's role is the permission; module read is needed to see the document.
	@Post(":doctype/:name/workflow")
	@HttpCode(200)
	async applyWorkflow(
		@Param("doctype") doctype: string,
		@Param("name") name: string,
		@Body(new ZodPipe(workflowApplySchema)) body: { action: string },
	) {
		const spec = await this.authorize(doctype, "read");
		const existing = await this.allowed(doctype, spec, name);
		await this.assertComplete(doctype, spec, existing);
		const before = await this.snapshot(spec, existing);
		const doc = await this.workflow.apply(
			this.companyId(),
			this.actorId(),
			doctype,
			name,
			body.action,
			spec.handler,
			this.loader(spec),
			(right) => this.permissions.assert(this.companyId(), this.actorId(), spec.module, right),
		);
		if (doc.docstatus === 1) await spec.afterSubmit?.(doc);
		const moved = doc.docstatus === existing.docstatus ? "Save" : doc.docstatus === 1 ? "Submit" : "Cancel";
		await this.notify(spec, doc, [moved], before);
		return this.withBody(spec, doc);
	}

	@Get(":doctype/:name/pdf")
	async pdf(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "read");
		const doc = await this.withBody(spec, await this.allowed(doctype, spec, name));
		const buffer = await this.print.pdf(await this.print.html(doc));
		return new StreamableFile(buffer, {
			type: "application/pdf",
			disposition: `inline; filename="${doctype}-${name}.pdf"`,
		});
	}

	@Get(":doctype/:name")
	async find(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "read");
		return this.withBody(spec, await this.allowed(doctype, spec, name));
	}

	@Put(":doctype/:name")
	async saveDraft(
		@Param("doctype") doctype: string,
		@Param("name") name: string,
		@Body() body: Record<string, unknown>,
	) {
		const spec = await this.authorize(doctype, "write");
		// A custom DocType's store cleans the body itself.
		const schema = this.handlers.schemaFor(doctype);
		if (!schema && !spec.store) throw new NotFoundException(`${doctype} has no body to save`);
		const result = schema?.safeParse(body);
		if (result && !result.success) {
			throw validationError(result.error.issues);
		}
		const existing = await this.allowed(doctype, spec, name);
		await this.customization.assertValid(this.companyId(), doctype, body);
		await this.guard(doctype, spec, existing, spec.store ? body : result?.data);
		await this.workflow.assertCanEdit(this.companyId(), this.actorId(), doctype, existing);
		const before = await this.snapshot(spec, existing);
		const doc = await this.lifecycle.saveDraft(
			this.companyId(),
			doctype,
			name,
			// A typed store parses the raw body itself.
			spec.store ? body : (result?.data ?? body),
			this.actorId(),
			spec.store,
		);
		await this.notify(spec, doc, [before ? "Save" : "New"], before);
		return this.withBody(spec, doc);
	}

	@Post(":doctype/:name/submit")
	@HttpCode(200)
	async submit(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "submit");
		await this.assertComplete(doctype, spec, await this.allowed(doctype, spec, name));
		const governed = this.governed(doctype, spec);
		const doc = await this.lifecycle.submit(
			this.companyId(),
			doctype,
			name,
			governed.handler,
			this.actorId(),
		);
		governed.afterCommit();
		await spec.afterSubmit?.(doc);
		await this.notify(spec, doc, ["Submit"]);
		return this.withBody(spec, doc);
	}

	@Post(":doctype/:name/cancel")
	@HttpCode(200)
	async cancel(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "cancel");
		await this.allowed(doctype, spec, name);
		const governed = this.governed(doctype, spec);
		const doc = await this.lifecycle.cancel(
			this.companyId(),
			doctype,
			name,
			governed.handler,
			this.actorId(),
		);
		governed.afterCommit();
		await this.notify(spec, doc, ["Cancel"]);
		return this.withBody(spec, doc);
	}

	@Post(":doctype/:name/amend")
	@HttpCode(200)
	async amend(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "create");
		await this.allowed(doctype, spec, name);
		const doc = await this.lifecycle.amend(this.companyId(), doctype, name, this.actorId(), spec.store);
		await this.notify(spec, doc, ["New"]);
		return this.withBody(spec, doc);
	}

	// A new draft made from a submitted document of another doctype (an order from a quotation, an invoice from an
	// order, a credit or debit note from an invoice). Needs read on the source and create on the target.
	@Post(":doctype/from/:source/:name")
	@HttpCode(200)
	async makeFrom(
		@Param("doctype") doctype: string,
		@Param("source") source: string,
		@Param("name") name: string,
		@Body() options: MakeFromOptions = {},
	) {
		const spec = await this.authorize(doctype, "create");
		const make = spec.makeFrom?.[source];
		if (!make) throw new NotFoundException(`A ${doctype} cannot be made from a ${source}`);
		const sourceSpec = await this.authorize(source, "read");
		const sourceDoc = await this.allowed(source, sourceSpec, name);
		const { body, series } = await make(this.dataSource.manager, sourceDoc, options ?? {});
		// Custom values whose fieldname the target also has are copied, as Frappe's mapper copies same-named fields.
		const values = ((await this.loader(sourceSpec)(this.dataSource.manager, sourceDoc)).custom ??
			{}) as Record<string, unknown>;
		const fields = await this.customization.fields(this.dataSource.manager, this.companyId(), doctype);
		body.custom = Object.fromEntries(
			fields
				.filter((field) => field.fieldname in values)
				.map((field) => [field.fieldname, values[field.fieldname]]),
		);
		await this.guard(doctype, spec, null, body as Record<string, unknown>);
		const doc = await this.lifecycle.create(this.companyId(), doctype, this.actorId(), {
			series: series ?? spec.series,
			store: spec.store,
			body,
		});
		await this.notify(spec, doc, ["New"]);
		return this.withBody(spec, doc);
	}

	// A doctype's own action (approve, reject, hold, resume, close, reopen, request-approval; an asset's depreciate,
	// scrap and restore, which take an optional body). Registered last, so
	// submit, cancel and amend match first.
	@Post(":doctype/:name/:action")
	@HttpCode(200)
	async action(
		@Param("doctype") doctype: string,
		@Param("name") name: string,
		@Param("action") action: string,
		@Body() body: Record<string, unknown> = {},
	) {
		const spec = await this.specFor(doctype);
		const run = spec?.actions?.[action];
		if (!spec || !run) throw new NotFoundException(`${doctype} has no action ${action}`);
		await this.permissions.assert(this.companyId(), this.actorId(), run.resource, run.action);
		await this.allowed(doctype, spec, name);
		const result = await run.run(this.companyId(), name, this.actorId(), body ?? {});
		const doc = await this.withBody(spec, await this.lifecycle.find(this.companyId(), doctype, name));
		// What the action made (a production plan's work orders), beside the document.
		return result && typeof result === "object" && !(result instanceof Document) ? { ...doc, result } : doc;
	}

	// Checks the module permission for this doctype. An unknown doctype is refused before anything else happens.
	private async authorize(doctype: string, action: "read" | "create" | "write" | "submit" | "cancel") {
		const spec = await this.specFor(doctype);
		if (!spec) {
			throw new BusinessRuleException(`Unknown doctype ${doctype}`);
		}
		await this.permissions.assert(this.companyId(), this.actorId(), spec.module, action);
		return spec;
	}

	// A standard doctype's spec, its store also keeping custom values; else the company's custom DocType's.
	private async specFor(doctype: string): Promise<DoctypeSpec | undefined> {
		const spec = this.handlers.spec(doctype);
		if (!spec) return this.customization.spec(this.companyId(), doctype);
		const header = DOCUMENT_TABLES[doctype]?.header;
		if (!spec.store || !header) return spec;
		return { ...spec, store: this.customization.withCustom(spec.store, header, this.companyId(), doctype) };
	}

	// Refuses to move on a document whose mandatory custom fields are empty.
	private async assertComplete(doctype: string, spec: DoctypeSpec, doc: Document) {
		await this.customization.assertValid(
			this.companyId(),
			doctype,
			await this.loader(spec)(this.dataSource.manager, doc),
		);
	}

	// The document, if the user's user permissions allow it (403 otherwise; 404 when it does not exist).
	private async allowed(doctype: string, spec: DoctypeSpec, name: string): Promise<Document> {
		const doc = await this.lifecycle.find(this.companyId(), doctype, name);
		await this.guard(doctype, spec, doc);
		return doc;
	}

	// Refuses (403) a document, or a body about to be saved, that links to a record the user may not use.
	private async guard(
		doctype: string,
		spec: DoctypeSpec,
		doc: Document | null,
		body?: Record<string, unknown>,
	) {
		const tables = DOCUMENT_TABLES[doctype];
		await this.userPermissions.assert(this.companyId(), this.actorId(), doctype, async () => ({
			entity: tables?.header,
			children: tables?.children,
			body: body ?? (doc ? await this.loader(spec)(this.dataSource.manager, doc) : {}),
		}));
	}

	private filter(doctype: string) {
		return this.userPermissions.documentFilter(
			this.companyId(),
			this.actorId(),
			doctype,
			DOCUMENT_TABLES[doctype]?.header,
			"d.id",
		);
	}

	// A typed doctype's body, read from its tables into `payload`, and its workflow state when a workflow governs it.
	private async withBody(spec: DoctypeSpec, doc: Document): Promise<Document> {
		const state = (await this.workflow.statesOf(this.companyId(), doc.doctype, [doc])).get(doc.id);
		const withState = state ? { ...doc, workflowState: state } : doc;
		if (!spec.store) return withState;
		return { ...withState, payload: await spec.store.load(this.dataSource.manager, doc) };
	}

	// List rows: a draft governed by a workflow shows its state as its status.
	private async withStates(doctype: string, docs: Document[], rows: object[]) {
		const states = await this.workflow.statesOf(this.companyId(), doctype, docs);
		if (!states.size) return rows;
		const docstatus = new Map(docs.map((doc) => [doc.id, doc.docstatus]));
		return rows.map((row) => {
			const id = (row as { id?: string }).id ?? "";
			const state = states.get(id);
			if (!state) return row;
			return {
				...row,
				workflowState: state,
				...(docstatus.get(id) === 0 ? { status: state.name } : {}),
			};
		});
	}

	// The body a workflow condition reads: the typed tables, else the payload.
	private loader(spec: DoctypeSpec): BodyLoader {
		return async (m, doc) => (spec.store ? await spec.store.load(m, doc) : doc.payload) ?? {};
	}

	// The record as notifications read it: its body with docstatus and workflow state name; null before its first save.
	private async snapshot(spec: DoctypeSpec, doc: Document): Promise<Record<string, unknown> | null> {
		const body = spec.store ? await spec.store.load(this.dataSource.manager, doc) : doc.payload;
		if (!body) return null;
		const state = (await this.workflow.statesOf(this.companyId(), doc.doctype, [doc])).get(doc.id);
		return { ...body, docstatus: doc.docstatus, workflowState: state?.name ?? null };
	}

	// Sends the doctype's notifications for this change, after it is committed. Never fails the request.
	private async notify(
		spec: DoctypeSpec,
		doc: Document,
		events: NotificationEvent[],
		before?: Record<string, unknown> | null,
	) {
		try {
			const body = await this.snapshot(spec, doc);
			if (!body) return;
			await this.notifications.fire({
				companyId: this.companyId(),
				actorId: this.actorId(),
				doctype: doc.doctype,
				events,
				id: doc.id,
				name: doc.name,
				owner: doc.createdById,
				body,
				before,
			});
		} catch {
			// fire() logs its own failures; a failed read here only skips the alerts.
		}
	}

	private governed(doctype: string, spec: DoctypeSpec) {
		return this.workflow.governed(this.companyId(), this.actorId(), doctype, spec.handler, this.loader(spec));
	}

	private companyId(): string {
		return this.cls.get<string>("companyId");
	}

	private actorId(): string {
		return this.cls.get<string>("userId");
	}
}
