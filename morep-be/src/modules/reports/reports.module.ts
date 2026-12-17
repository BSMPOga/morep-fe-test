import { Module } from "@nestjs/common";
import { ReportBuilderService } from "./report-builder.service";
import { ReportsController } from "./reports.controller";
import { SavedReportsService } from "./saved-reports.service";

// The Report Builder and saved reports (docs/modules/report-builder.md).
@Module({
	controllers: [ReportsController],
	providers: [ReportBuilderService, SavedReportsService],
})
export class ReportsModule {}
