import { Module } from "@nestjs/common";
import { NamingSeriesModule } from "../naming-series/naming-series.module";
import { PlatformModule } from "../platform/platform.module";
import { RolesModule } from "../roles/roles.module";
import { CompanySettingsService } from "./company-settings.service";
import { LedgerChecksService } from "./ledger-checks.service";
import { MastersController } from "./masters.controller";
import { PreferencesController } from "./preferences.controller";
import { MastersService } from "./masters.service";
import { PreferencesService } from "./preferences.service";

// Setup: the company's profile and defaults, and the masters later modules link to.
@Module({
	imports: [PlatformModule, RolesModule, NamingSeriesModule],
	controllers: [MastersController, PreferencesController],
	providers: [MastersService, LedgerChecksService, CompanySettingsService, PreferencesService],
	exports: [MastersService, LedgerChecksService, CompanySettingsService, PreferencesService],
})
export class SetupModule {}
