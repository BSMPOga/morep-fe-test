import { Module } from "@nestjs/common";
import { PlatformModule } from "../platform/platform.module";
import { DataImportController } from "./data-import.controller";
import { DataImportService } from "./data-import.service";

// Data Import (docs/modules/data-import.md). Records go through the masters and documents controllers, found at run
// time, so their modules need not be imported here.
@Module({
	imports: [PlatformModule],
	controllers: [DataImportController],
	providers: [DataImportService],
})
export class DataImportModule {}
