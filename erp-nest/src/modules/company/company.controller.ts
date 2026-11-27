import { Body, Controller, Get, Put, UseGuards } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { ClsService } from "nestjs-cls";
import { Repository } from "typeorm";
import { Company } from "./entities/company.entity";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermission } from "../../common/require-permission.decorator";
import { CompanySettingsService } from "../setup/company-settings.service";

@Controller("company")
@UseGuards(AuthGuard, PermissionsGuard)
export class CompanyController {
	constructor(
		private readonly cls: ClsService,
		private readonly settings: CompanySettingsService,
		@InjectRepository(Company) private readonly companies: Repository<Company>,
	) {}

	// Only ever returns the caller's own company. The company id comes from the verified token.
	@Get()
	current() {
		return this.companies.findOneByOrFail({ id: this.cls.get<string>("companyId") });
	}

	@Put()
	@RequirePermission("setup", "write")
	update(@Body() body: unknown) {
		return this.settings.update(this.cls.get<string>("companyId"), body);
	}
}
