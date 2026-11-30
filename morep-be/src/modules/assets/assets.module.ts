import { Module } from "@nestjs/common";
import { JobsModule } from "../jobs/jobs.module";
import { NamingSeriesModule } from "../naming-series/naming-series.module";
import { PlatformModule } from "../platform/platform.module";
import { RolesModule } from "../roles/roles.module";
import { SetupModule } from "../setup/setup.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { AssetsController } from "./assets.controller";
import { AssetsDocumentsService } from "./assets-documents.service";
import { AssetsPostingService } from "./assets-posting.service";
import { AssetsScheduler } from "./assets.scheduler";

// Asset, movement, repair and maintenance log documents, depreciation posting, and disposal. The generic document
// routes (DocumentsModule) use the services exported here; selling uses the posting service to sell assets.
@Module({
	imports: [PlatformModule, SetupModule, TransactionsModule, NamingSeriesModule, RolesModule, JobsModule],
	controllers: [AssetsController],
	providers: [AssetsDocumentsService, AssetsPostingService, AssetsScheduler],
	exports: [AssetsDocumentsService, AssetsPostingService],
})
export class AssetsModule {}
