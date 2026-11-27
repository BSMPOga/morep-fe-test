import { Module } from "@nestjs/common";
import { PlatformModule } from "../platform/platform.module";
import { AuditController } from "./audit.controller";

@Module({
	imports: [PlatformModule],
	controllers: [AuditController],
})
export class AuditModule {}
