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
import { DocumentLifecycleService } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { DocumentHandlersService, DoctypeSpec, MakeFromOptions } from "./document-handlers.service";
import { PrintService } from "./print.service";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { documentPageQuerySchema, type DocumentPageQuery } from "../../shared";

// Every route works on the caller's company only. A document of another company is a 404. Each action needs the
// matching permission on the doctype's module: read, create (draft or amend), write (edit a draft), submit, cancel.
// A doctype with typed tables returns its body as `payload` all the same.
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
		const docs = await this.lifecycle.list(this.companyId(), doctype, Number(limit) || 20);
		return spec.summaries ? spec.summaries(docs) : docs;
	}

	// The list screen's route: one page, filtered and sorted in the database, with the count of every match.
	// Document names come from naming series, so no document is called "page".
	@Get(":doctype/page")
	async page(
		@Param("doctype") doctype: string,
		@Query(new ZodPipe(documentPageQuerySchema)) query: DocumentPageQuery,
	) {
		const spec = await this.authorize(doctype, "read");
		const [docs, total] = await this.lifecycle.page(this.companyId(), doctype, query);
		return { rows: spec.summaries ? await spec.summaries(docs) : docs, total };
	}

	@Get(":doctype/:name/pdf")
	async pdf(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "read");
		const doc = await this.withBody(spec, await this.lifecycle.find(this.companyId(), doctype, name));
		const buffer = await this.print.pdf(await this.print.html(doc));
		return new StreamableFile(buffer, {
			type: "application/pdf",
			disposition: `inline; filename="${doctype}-${name}.pdf"`,
		});
	}

	@Get(":doctype/:name")
	async find(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "read");
		return this.withBody(spec, await this.lifecycle.find(this.companyId(), doctype, name));
	}

	@Put(":doctype/:name")
	async saveDraft(
		@Param("doctype") doctype: string,
		@Param("name") name: string,
		@Body() body: Record<string, unknown>,
	) {
		const spec = await this.authorize(doctype, "write");
		const schema = this.handlers.schemaFor(doctype);
		if (!schema) throw new NotFoundException(`${doctype} has no body to save`);
		const result = schema.safeParse(body);
		if (!result.success) {
			throw validationError(result.error.issues);
		}
		const doc = await this.lifecycle.saveDraft(
			this.companyId(),
			doctype,
			name,
			// A typed store parses the raw body itself.
			spec.store ? body : result.data,
			this.actorId(),
			spec.store,
		);
		return this.withBody(spec, doc);
	}

	@Post(":doctype/:name/submit")
	@HttpCode(200)
	async submit(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "submit");
		const doc = await this.lifecycle.submit(this.companyId(), doctype, name, spec.handler, this.actorId());
		await spec.afterSubmit?.(doc);
		return this.withBody(spec, doc);
	}

	@Post(":doctype/:name/cancel")
	@HttpCode(200)
	async cancel(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "cancel");
		const doc = await this.lifecycle.cancel(this.companyId(), doctype, name, spec.handler, this.actorId());
		return this.withBody(spec, doc);
	}

	@Post(":doctype/:name/amend")
	@HttpCode(200)
	async amend(@Param("doctype") doctype: string, @Param("name") name: string) {
		const spec = await this.authorize(doctype, "create");
		const doc = await this.lifecycle.amend(this.companyId(), doctype, name, this.actorId(), spec.store);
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
		await this.authorize(source, "read");
		const sourceDoc = await this.lifecycle.find(this.companyId(), source, name);
		const { body, series } = await make(this.dataSource.manager, sourceDoc, options ?? {});
		const doc = await this.lifecycle.create(this.companyId(), doctype, this.actorId(), {
			series: series ?? spec.series,
			store: spec.store,
			body,
		});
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
		const spec = this.handlers.spec(doctype);
		const run = spec?.actions?.[action];
		if (!spec || !run) throw new NotFoundException(`${doctype} has no action ${action}`);
		await this.permissions.assert(this.companyId(), this.actorId(), run.resource, run.action);
		const result = await run.run(this.companyId(), name, this.actorId(), body ?? {});
		const doc = await this.withBody(spec, await this.lifecycle.find(this.companyId(), doctype, name));
		// What the action made (a production plan's work orders), beside the document.
		return result && typeof result === "object" && !(result instanceof Document) ? { ...doc, result } : doc;
	}

	// Checks the module permission for this doctype. An unknown doctype is refused before anything else happens.
	private async authorize(doctype: string, action: "read" | "create" | "write" | "submit" | "cancel") {
		const spec = this.handlers.spec(doctype);
		if (!spec) {
			throw new BusinessRuleException(`Unknown doctype ${doctype}`);
		}
		await this.permissions.assert(this.companyId(), this.actorId(), spec.module, action);
		return spec;
	}

	// A typed doctype's body, read from its tables into `payload`.
	private async withBody(spec: DoctypeSpec, doc: Document): Promise<Document> {
		if (!spec.store) return doc;
		return { ...doc, payload: await spec.store.load(this.dataSource.manager, doc) };
	}

	private companyId(): string {
		return this.cls.get<string>("companyId");
	}

	private actorId(): string {
		return this.cls.get<string>("userId");
	}
}
