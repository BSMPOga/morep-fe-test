import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CompanyController } from "./company.controller";
import { Company } from "./entities/company.entity";
import { SetupModule } from "../setup/setup.module";
import { RolesModule } from "../roles/roles.module";

@Module({
	imports: [TypeOrmModule.forFeature([Company]), SetupModule, RolesModule],
	controllers: [CompanyController],
})
export class CompanyModule {}
