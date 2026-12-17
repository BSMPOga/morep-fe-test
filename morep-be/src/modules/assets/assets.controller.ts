import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from "@nestjs/common";
import { optionsQuerySchema, type OptionsQuery } from "../../shared";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsService } from "../roles/permissions.service";
import { today } from "../transactions/document-tables";
import { AssetsDocumentsService } from "./assets-documents.service";
import { AssetsPostingService } from "./assets-posting.service";

// Asset routes beside the generic document routes: link options for asset pickers, and posting due depreciation.
@Controller("assets")
@UseGuards(AuthGuard)
export class AssetsController {
	constructor(
		private readonly cls: ClsService,
		private readonly documents: AssetsDocumentsService,
		private readonly posting: AssetsPostingService,
		private readonly permissions: PermissionsService,
	) {}

	// Any signed-in user, like the masters' link options (a sales invoice row links to an asset).
	@Get("options")
	options(@Query(new ZodPipe(optionsQuerySchema)) query: OptionsQuery) {
		return this.documents.options(this.companyId(), query);
	}

	// What the hourly run does, now: depreciation due on or before the date (today when none) is posted.
	@Post("post-depreciation")
	@HttpCode(200)
	async postDepreciation(@Body() body: { date?: string } = {}) {
		await this.permissions.assert(this.companyId(), this.actorId(), "assets", "submit");
		return this.posting.postDue(this.companyId(), body?.date ?? today());
	}

	private companyId(): string {
		return this.cls.get<string>("companyId");
	}

	private actorId(): string {
		return this.cls.get<string>("userId");
	}
}
