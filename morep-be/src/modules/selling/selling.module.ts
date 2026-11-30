import { ManufacturingModule } from "../manufacturing/manufacturing.module";
import { StockOperationsModule } from "../stock-operations/stock-operations.module";
import { ProjectsModule } from "../projects/projects.module";
import { Module } from "@nestjs/common";
import { AssetsModule } from "../assets/assets.module";
import { PlatformModule } from "../platform/platform.module";
import { SetupModule } from "../setup/setup.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { PricingService } from "./pricing.service";
import { SellingDocumentsService } from "./selling-documents.service";
import { SellingPostingService } from "./selling-posting.service";

// Quotation, sales order and sales invoice. The generic document routes (DocumentsModule) use the services exported
// here for storage, posting, order actions and mapping.
@Module({
	imports: [
		ManufacturingModule,
		PlatformModule,
		SetupModule,
		TransactionsModule,
		AssetsModule,
		ProjectsModule,
		StockOperationsModule,
	],
	providers: [PricingService, SellingDocumentsService, SellingPostingService],
	exports: [SellingDocumentsService, SellingPostingService],
})
export class SellingModule {}
