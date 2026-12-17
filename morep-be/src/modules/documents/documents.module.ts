import { StockOperationsModule } from "../stock-operations/stock-operations.module";
import { Module } from "@nestjs/common";
import { AccountsModule } from "../accounts/accounts.module";
import { AssetsModule } from "../assets/assets.module";
import { BuyingModule } from "../buying/buying.module";
import { PlatformModule } from "../platform/platform.module";
import { SellingModule } from "../selling/selling.module";
import { SetupModule } from "../setup/setup.module";
import { StockModule } from "../stock/stock.module";
import { ProjectsModule } from "../projects/projects.module";
import { ManufacturingModule } from "../manufacturing/manufacturing.module";
import { DocumentHandlersService } from "./document-handlers.service";
import { PrintService } from "./print.service";
import { DocumentsController } from "./documents.controller";
import { WorkflowModule } from "../workflow/workflow.module";

@Module({
	imports: [
		PlatformModule,
		WorkflowModule,
		SetupModule,
		BuyingModule,
		SellingModule,
		AssetsModule,
		StockModule,
		ManufacturingModule,
		ProjectsModule,
		AccountsModule,
		StockOperationsModule,
	],
	controllers: [DocumentsController],
	providers: [DocumentHandlersService, PrintService],
})
export class DocumentsModule {}
