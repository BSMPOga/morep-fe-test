import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { reportRunSchema, savedReportSchema, type ReportRun, type SavedReportInput } from "../../shared";
import { ReportBuilderService } from "./report-builder.service";
import { SavedReportsService } from "./saved-reports.service";

// The Report Builder and saved reports. Each route checks the module read of the report's source itself.
@Controller("reports")
@UseGuards(AuthGuard)
export class ReportsController {
	constructor(
		private readonly cls: ClsService,
		private readonly builder: ReportBuilderService,
		private readonly saved: SavedReportsService,
	) {}

	@Get("doctypes")
	doctypes() {
		return this.builder.doctypes(this.companyId(), this.userId());
	}

	@Get("doctypes/:doctype/fields")
	fields(@Param("doctype") doctype: string) {
		return this.builder.fields(this.companyId(), this.userId(), doctype);
	}

	@Post("doctypes/:doctype/run")
	@HttpCode(200)
	run(@Param("doctype") doctype: string, @Body(new ZodPipe(reportRunSchema)) body: ReportRun) {
		return this.builder.run(this.companyId(), this.userId(), doctype, body);
	}

	@Get()
	list() {
		return this.saved.list(this.companyId(), this.userId());
	}

	@Get(":id")
	find(@Param("id") id: string) {
		return this.saved.find(this.companyId(), this.userId(), id);
	}

	@Post()
	@HttpCode(200)
	create(@Body(new ZodPipe(savedReportSchema)) body: SavedReportInput) {
		return this.saved.create(this.companyId(), this.userId(), body);
	}

	@Put(":id")
	update(@Param("id") id: string, @Body(new ZodPipe(savedReportSchema)) body: SavedReportInput) {
		return this.saved.update(this.companyId(), this.userId(), id, body);
	}

	@Delete(":id")
	@HttpCode(200)
	async remove(@Param("id") id: string) {
		await this.saved.remove(this.companyId(), this.userId(), id);
	}

	private companyId() {
		return this.cls.get<string>("companyId");
	}

	private userId() {
		return this.cls.get<string>("userId");
	}
}
