import { Module } from "@nestjs/common";
import { MailModule } from "../mail/mail.module";
import { PlatformModule } from "../platform/platform.module";
import { RolesModule } from "../roles/roles.module";
import { SetupModule } from "../setup/setup.module";
import { ProjectHrService } from "./project-hr.service";
import { ProjectsController } from "./projects.controller";
import { ProjectsReportsService } from "./projects-reports.service";
import { ProjectsScheduler } from "./projects.scheduler";
import { ProjectsService } from "./projects.service";

// Timesheets and their billing, expense claims, timesheet-based salary slips, project updates and the project
// reports. Projects, tasks, types, templates and activities are masters (setup's MastersService with the rules in
// projects-rules.ts); the generic document routes use the services exported here, and sales invoices bill
// timesheets.
@Module({
	imports: [PlatformModule, SetupModule, MailModule, RolesModule],
	controllers: [ProjectsController],
	providers: [ProjectsService, ProjectHrService, ProjectsReportsService, ProjectsScheduler],
	exports: [ProjectsService, ProjectHrService],
})
export class ProjectsModule {}
