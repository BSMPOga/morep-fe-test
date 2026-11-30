import { StockOperationsModule } from "../stock-operations/stock-operations.module";
import { Module } from "@nestjs/common";
import { ManufacturingModule } from "../manufacturing/manufacturing.module";
import { PlatformModule } from "../platform/platform.module";
import { RolesModule } from "../roles/roles.module";
import { SetupModule } from "../setup/setup.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { StockController } from "./stock.controller";
import { StockDocumentsService } from "./stock-documents.service";
import { StockPostingService } from "./stock-posting.service";
import { StockReportsService } from "./stock-reports.service";

// Stock entries, stock reconciliations and the stock reports. Purchase receipts and delivery notes are posted by the
// buying and selling services, which share their rules; the generic document routes (DocumentsModule) use the
// services exported here.
@Module({
	imports: [
		PlatformModule,
		SetupModule,
		TransactionsModule,
		RolesModule,
		ManufacturingModule,
		StockOperationsModule,
	],
	controllers: [StockController],
	providers: [StockDocumentsService, StockPostingService, StockReportsService],
	exports: [StockDocumentsService, StockPostingService],
})
export class StockModule {}
