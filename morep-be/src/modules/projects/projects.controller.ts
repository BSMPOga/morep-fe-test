import { Controller, Get, HttpCode, NotFoundException, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsService } from "../roles/permissions.service";
import { ProjectHrService } from "./project-hr.service";
import { ProjectsFilters, ProjectsReportsService } from "./projects-reports.service";
import { ProjectsService } from "./projects.service";

// Project updates on request, the billable timesheets an invoice can bill, and the project reports.
@Controller("projects")
@UseGuards(AuthGuard)
export class ProjectsController {
	constructor(
		private readonly cls: ClsService,
		private readonly permissions: PermissionsService,
		private readonly hr: ProjectHrService,
		private readonly projects: ProjectsService,
		private readonly reports: ProjectsReportsService,
	) {}

	@Post(":id/request-update")
	@HttpCode(200)
	async requestUpdate(@Param("id") id: string) {
		const companyId = await this.allowed("write");
		return this.hr.requestUpdate(companyId, id, this.cls.get<string>("userId"));
	}

	// Read by invoice users too: accounts or projects read.
	@Get("billable-timesheets")
	async billable(@Query() filters: { customerId?: string; projectId?: string }) {
		const companyId = this.cls.get<string>("companyId");
		const userId = this.cls.get<string>("userId");
		const canProjects = await this.permissions.can(companyId, userId, "projects", "read");
		if (!canProjects) await this.permissions.assert(companyId, userId, "accounts", "read");
		return this.projects.billableTimesheets(companyId, filters);
	}

	@Get("reports/:report")
	async report(@Param("report") report: string, @Query() filters: ProjectsFilters) {
		const companyId = await this.allowed("read");
		switch (report) {
			case "project-summary":
				return this.reports.projectSummary(companyId);
			case "daily-timesheet-summary":
				return this.reports.dailyTimesheetSummary(companyId, filters);
			case "timesheet-billing-summary":
				return this.reports.timesheetBillingSummary(companyId, filters);
			case "delayed-tasks-summary":
				return this.reports.delayedTasksSummary(companyId, filters);
			default:
				throw new NotFoundException(`Report ${report} not found`);
		}
	}

	private async allowed(action: "read" | "write") {
		const companyId = this.cls.get<string>("companyId");
		await this.permissions.assert(companyId, this.cls.get<string>("userId"), "projects", action);
		return companyId;
	}
}
