import {
	Body,
	Controller,
	Get,
	Header,
	HttpCode,
	Param,
	Post,
	UploadedFile,
	UseGuards,
	UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { BusinessRuleException } from "../../common/errors";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { importOptionsSchema, type ImportOptions } from "../../shared";
import { DataImportService } from "./data-import.service";

const upload = FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Data Import (docs/modules/data-import.md). Any signed-in user: each record is checked as in the forms.
@Controller("data-import")
@UseGuards(AuthGuard)
export class DataImportController {
	constructor(
		private readonly cls: ClsService,
		private readonly imports: DataImportService,
	) {}

	@Get("doctypes")
	doctypes() {
		return this.imports.doctypes(this.companyId());
	}

	@Get()
	list() {
		return this.imports.list(this.companyId(), this.actorId());
	}

	@Get(":doctype/template")
	@Header("Content-Type", "text/csv; charset=utf-8")
	template(@Param("doctype") doctype: string) {
		return this.imports.template(this.companyId(), doctype);
	}

	@Get(":id")
	find(@Param("id") id: string) {
		return this.imports.find(this.companyId(), this.actorId(), id);
	}

	@Post(":doctype/preview")
	@HttpCode(200)
	@UseInterceptors(upload)
	preview(
		@Param("doctype") doctype: string,
		@UploadedFile() file: Express.Multer.File | undefined,
		@Body(new ZodPipe(importOptionsSchema)) options: ImportOptions,
	) {
		return this.imports.preview(this.companyId(), doctype, this.text(file), options);
	}

	@Post(":doctype")
	@HttpCode(200)
	@UseInterceptors(upload)
	run(
		@Param("doctype") doctype: string,
		@UploadedFile() file: Express.Multer.File | undefined,
		@Body(new ZodPipe(importOptionsSchema)) options: ImportOptions,
	) {
		const text = this.text(file);
		return this.imports.run(
			this.companyId(),
			this.actorId(),
			doctype,
			file?.originalname ?? "",
			text,
			options,
		);
	}

	private text(file: Express.Multer.File | undefined): string {
		if (!file) throw new BusinessRuleException("Choose a CSV file to import");
		return file.buffer.toString("utf8");
	}

	private companyId() {
		return this.cls.get<string>("companyId");
	}

	private actorId() {
		return this.cls.get<string>("userId");
	}
}
