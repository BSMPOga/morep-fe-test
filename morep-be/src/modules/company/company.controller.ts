import {
	Body,
	Controller,
	ForbiddenException,
	Get,
	HttpCode,
	Param,
	ParseUUIDPipe,
	Post,
	Put,
	UseGuards,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { ClsService } from "nestjs-cls";
import { DataSource, In, Repository } from "typeorm";
import {
	companyModulesSchema,
	createChildCompanySchema,
	type CompanyModulesInput,
	type CompanySummary,
	type CreateChildCompanyInput,
	type ModuleToggle,
} from "../../shared";
import { Company } from "./entities/company.entity";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermission } from "../../common/require-permission.decorator";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { AuthService } from "../auth/auth.service";
import { CompanyTreeService } from "../roles/company-tree.service";
import { PERMISSION_DENIED } from "../roles/permissions.service";
import { CompanySettingsService } from "../setup/company-settings.service";

const summary = (company: Company, currentId?: string): CompanySummary => ({
	id: company.id,
	name: company.name,
	parentCompanyId: company.parentCompanyId,
	disabledModules: company.disabledModules as ModuleToggle[],
	...(currentId ? { current: company.id === currentId } : {}),
});

@Controller("company")
@UseGuards(AuthGuard, PermissionsGuard)
export class CompanyController {
	constructor(
		private readonly cls: ClsService,
		private readonly dataSource: DataSource,
		private readonly settings: CompanySettingsService,
		private readonly tree: CompanyTreeService,
		private readonly auth: AuthService,
		@InjectRepository(Company) private readonly companies: Repository<Company>,
	) {}

	private get companyId() {
		return this.cls.get<string>("companyId");
	}

	private async assertSystemManager(companyId = this.companyId) {
		if (
			!(await this.tree.isSystemManager(this.dataSource.manager, companyId, this.cls.get<string>("userId")))
		) {
			throw new ForbiddenException(PERMISSION_DENIED);
		}
	}

	// Only ever returns the caller's own company. The company id comes from the verified token.
	@Get()
	current() {
		return this.companies.findOneByOrFail({ id: this.companyId });
	}

	@Put()
	@RequirePermission("setup", "write")
	update(@Body() body: unknown) {
		return this.settings.update(this.companyId, body);
	}

	// The companies the user can switch to (docs/modules/multi-company.md).
	@Get("mine")
	async mine(): Promise<CompanySummary[]> {
		return (await this.tree.mine(this.cls.get<string>("userId"))).map((company) =>
			summary(company, this.companyId),
		);
	}

	// Every company below the current one.
	@Get("children")
	@RequirePermission("core", "read")
	async children(): Promise<CompanySummary[]> {
		const ids = (await this.tree.subtree(this.dataSource.manager, this.companyId))
			.map((row) => row.id)
			.filter((id) => id !== this.companyId);
		if (!ids.length) return [];
		return (await this.companies.find({ where: { id: In(ids) }, order: { name: "ASC" } })).map((c) =>
			summary(c),
		);
	}

	@Post("children")
	@HttpCode(200)
	async createChild(
		@Body(new ZodPipe(createChildCompanySchema)) body: CreateChildCompanyInput,
	): Promise<CompanySummary> {
		await this.assertSystemManager();
		return this.dataSource.transaction(async (m) => {
			const { company } = await this.auth.createCompany(m, body, this.companyId);
			await this.tree.sync(m, company.id);
			return summary(company);
		});
	}

	// A top-level company sets its own toggles; a child's are set only from one of its ancestors.
	@Put(":id/modules")
	async setModules(
		@Param("id", ParseUUIDPipe) id: string,
		@Body(new ZodPipe(companyModulesSchema)) body: CompanyModulesInput,
	): Promise<CompanySummary> {
		await this.assertSystemManager();
		const target = await this.companies.findOneBy({ id });
		const allowed =
			target &&
			(id === this.companyId
				? target.parentCompanyId === null
				: await this.tree.isBelow(this.dataSource.manager, this.companyId, id));
		if (!target || !allowed) throw new ForbiddenException(PERMISSION_DENIED);
		await this.companies.update(id, { disabledModules: body.disabledModules });
		return summary({ ...target, disabledModules: body.disabledModules });
	}
}
