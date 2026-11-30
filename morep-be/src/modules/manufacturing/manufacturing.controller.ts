import {
	Body,
	Controller,
	Get,
	HttpCode,
	NotFoundException,
	Param,
	Post,
	Query,
	UseGuards,
} from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsService } from "../roles/permissions.service";
import { ManufacturingExtendedService } from "./manufacturing-extended.service";
import { ManufacturingFilters, ManufacturingReportsService } from "./manufacturing-reports.service";

// The BOM Update Tool and the manufacturing reports.
@Controller("manufacturing")
@UseGuards(AuthGuard)
export class ManufacturingController {
	constructor(
		private readonly cls: ClsService,
		private readonly permissions: PermissionsService,
		private readonly extended: ManufacturingExtendedService,
		private readonly reports: ManufacturingReportsService,
	) {}

	@Post("bom-update/replace")
	@HttpCode(200)
	async replace(@Body() body: { currentBomId?: string; newBomId?: string }) {
		return this.extended.replaceBom(await this.allowed("write"), body ?? {});
	}

	@Post("bom-update/costs")
	@HttpCode(200)
	async costs() {
		return this.extended.updateCosts(await this.allowed("write"));
	}

	@Get("reports/:report")
	async report(@Param("report") report: string, @Query() filters: ManufacturingFilters) {
		const companyId = await this.allowed("read");
		switch (report) {
			case "work-order-summary":
				return this.reports.workOrderSummary(companyId);
			case "bom-stock-report":
				return this.reports.bomStockReport(companyId, filters);
			case "job-card-summary":
				return this.reports.jobCardSummary(companyId);
			case "downtime-analysis":
				return this.reports.downtimeAnalysis(companyId, filters);
			case "production-analytics":
				return this.reports.productionAnalytics(companyId, filters);
			case "bom-explorer":
				return this.reports.bomExplorer(companyId, filters);
			default:
				throw new NotFoundException(`Report ${report} not found`);
		}
	}

	private async allowed(action: "read" | "write") {
		const companyId = this.cls.get<string>("companyId");
		await this.permissions.assert(companyId, this.cls.get<string>("userId"), "manufacturing", action);
		return companyId;
	}
}
