import { RolesModule } from "../roles/roles.module";
import { ManufacturingController } from "./manufacturing.controller";
import { ManufacturingExtendedService } from "./manufacturing-extended.service";
import { ManufacturingReportsService } from "./manufacturing-reports.service";
import { Module } from "@nestjs/common";
import { NamingSeriesModule } from "../naming-series/naming-series.module";
import { PlatformModule } from "../platform/platform.module";
import { SetupModule } from "../setup/setup.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { ManufacturingDocumentsService } from "./manufacturing-documents.service";
import { ManufacturingPostingService } from "./manufacturing-posting.service";

// BOMs, work orders, job cards, production plans and material requests. The generic document routes
// (DocumentsModule) use the services exported here; stock entries move work orders, purchase orders order material
// requests.
@Module({
	imports: [PlatformModule, SetupModule, TransactionsModule, NamingSeriesModule, RolesModule],
	controllers: [ManufacturingController],
	providers: [
		ManufacturingDocumentsService,
		ManufacturingPostingService,
		ManufacturingExtendedService,
		ManufacturingReportsService,
	],
	exports: [ManufacturingDocumentsService, ManufacturingPostingService, ManufacturingExtendedService],
})
export class ManufacturingModule {}
