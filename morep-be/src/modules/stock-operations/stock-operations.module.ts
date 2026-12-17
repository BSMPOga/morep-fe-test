import { Module } from "@nestjs/common";
import { PlatformModule } from "../platform/platform.module";
import { SetupModule } from "../setup/setup.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { LandedCostService } from "./landed-cost.service";
import { PackingService } from "./packing.service";
import { PickListService } from "./pick-list.service";
import { QualityService } from "./quality.service";

// Quality inspections, landed cost vouchers, pick lists, packing slips and shipments. The generic document routes
// (DocumentsModule) use these services; buying, selling and stock call their checks when their documents submit and
// cancel. Putaway rules are masters (stock-operations-rules.ts) applied by `applyPutaway` on save.
@Module({
	imports: [PlatformModule, SetupModule, TransactionsModule],
	providers: [QualityService, LandedCostService, PickListService, PackingService],
	exports: [QualityService, LandedCostService, PickListService, PackingService],
})
export class StockOperationsModule {}
