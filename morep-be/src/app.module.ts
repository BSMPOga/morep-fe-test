import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { ApiExceptionFilter } from "./common/api-exception.filter";
import { JwtModule } from "@nestjs/jwt";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ClsModule } from "nestjs-cls";
import { dataSourceOptions, env } from "./config";
import { HealthController } from "./health.controller";
import { AuthModule } from "./modules/auth/auth.module";
import { CompanyModule } from "./modules/company/company.module";
import { CustomizationModule } from "./modules/customization/customization.module";
import { DataImportModule } from "./modules/data-import/data-import.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { ReportsModule } from "./modules/reports/reports.module";
import { DocumentsModule } from "./modules/documents/documents.module";
import { PlatformModule } from "./modules/platform/platform.module";
import { AuditModule } from "./modules/audit/audit.module";
import { FilesModule } from "./modules/files/files.module";
import { JobsModule } from "./modules/jobs/jobs.module";
import { RolesModule } from "./modules/roles/roles.module";
import { SetupModule } from "./modules/setup/setup.module";
import { UsersModule } from "./modules/users/users.module";

@Module({
	imports: [
		ClsModule.forRoot({ global: true, middleware: { mount: true } }),
		JwtModule.register({ global: true, secret: env.JWT_SECRET }),
		TypeOrmModule.forRoot(dataSourceOptions),
		AuthModule,
		CompanyModule,
		PlatformModule,
		RolesModule,
		CustomizationModule,
		DataImportModule,
		NotificationsModule,
		ReportsModule,
		UsersModule,
		DocumentsModule,
		AuditModule,
		JobsModule,
		FilesModule,
		SetupModule,
	],
	controllers: [HealthController],
	// One error standard for every route (src/common/errors.ts).
	providers: [{ provide: APP_FILTER, useClass: ApiExceptionFilter }],
})
export class AppModule {}
