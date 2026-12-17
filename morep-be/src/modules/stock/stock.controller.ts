import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsService } from "../roles/permissions.service";
import { StockFilters, StockReportsService } from "./stock-reports.service";

// The stock reports and the batch and serial number pickers. Each needs stock read rights.
@Controller("stock")
@UseGuards(AuthGuard)
export class StockController {
	constructor(
		private readonly cls: ClsService,
		private readonly reports: StockReportsService,
		private readonly permissions: PermissionsService,
	) {}

	@Get("balance")
	async balance(@Query() filters: StockFilters) {
		return this.reports.balance(await this.reader(), filters);
	}

	@Get("ledger")
	async ledger(@Query() filters: StockFilters) {
		return this.reports.ledger(await this.reader(), filters);
	}

	@Get("ageing")
	async ageing(@Query() filters: StockFilters) {
		return this.reports.ageing(await this.reader(), filters);
	}

	@Get("projected")
	async projected(@Query() filters: StockFilters) {
		return this.reports.projected(await this.reader(), filters);
	}

	@Get("batches")
	async batches(@Query() filters: StockFilters) {
		return this.reports.batches(await this.reader(), filters);
	}

	@Get("serial-nos")
	async serialNos(@Query() filters: StockFilters) {
		return this.reports.serialNos(await this.reader(), filters);
	}

	// The company, once the user is known to read stock there.
	private async reader() {
		const companyId = this.cls.get<string>("companyId");
		await this.permissions.assert(companyId, this.cls.get<string>("userId"), "stock", "read");
		return companyId;
	}
}
