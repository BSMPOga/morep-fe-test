import { BankingService } from "./banking.service";
import { Module } from "@nestjs/common";
import { AssetsModule } from "../assets/assets.module";
import { PlatformModule } from "../platform/platform.module";
import { RolesModule } from "../roles/roles.module";
import { SetupModule } from "../setup/setup.module";
import { AccountsController } from "./accounts.controller";
import { AccountsDocumentsService } from "./accounts-documents.service";
import { AccountsPostingService } from "./accounts-posting.service";
import { AccountsReportsService } from "./accounts-reports.service";

// Journal entries, payment entries, payment reconciliations, period closing vouchers and the financial reports. The
// generic document routes (DocumentsModule) use the services exported here.
@Module({
	imports: [PlatformModule, SetupModule, RolesModule, AssetsModule],
	controllers: [AccountsController],
	providers: [AccountsDocumentsService, AccountsPostingService, AccountsReportsService, BankingService],
	exports: [AccountsDocumentsService, AccountsPostingService, BankingService],
})
export class AccountsModule {}
