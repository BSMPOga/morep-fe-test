import { StockOperationsModule } from "../stock-operations/stock-operations.module";
import { Module } from "@nestjs/common";
import { MailModule } from "../mail/mail.module";
import { ManufacturingModule } from "../manufacturing/manufacturing.module";
import { PlatformModule } from "../platform/platform.module";
import { RolesModule } from "../roles/roles.module";
import { SetupModule } from "../setup/setup.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { BuyingDocumentsService } from "./buying-documents.service";
import { BuyingPostingService } from "./buying-posting.service";
import { BuyingController } from "./buying.controller";

// Request for quotation, supplier quotation, purchase order and purchase invoice. The generic document routes
// (DocumentsModule) use the services exported here; the controller adds approval, hold, close and mapping.
@Module({
	imports: [
		PlatformModule,
		SetupModule,
		MailModule,
		RolesModule,
		TransactionsModule,
		ManufacturingModule,
		StockOperationsModule,
	],
	controllers: [BuyingController],
	providers: [BuyingDocumentsService, BuyingPostingService],
	exports: [BuyingDocumentsService, BuyingPostingService],
})
export class BuyingModule {}
