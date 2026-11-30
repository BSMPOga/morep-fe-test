import {
	Body,
	Controller,
	Get,
	Param,
	ParseUUIDPipe,
	Post,
	Put,
	Query,
	UseGuards,
	HttpCode,
} from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import {
	createRoleSchema,
	listPageQuerySchema,
	optionsQuerySchema,
	setPermissionsSchema,
	type CreateRoleInput,
	type ListPageQuery,
	type OptionsQuery,
	type SetPermissionsInput,
} from "../../shared";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermission } from "../../common/require-permission.decorator";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { RolesService } from "./roles.service";

@Controller("roles")
@UseGuards(AuthGuard, PermissionsGuard)
export class RolesController {
	constructor(
		private readonly cls: ClsService,
		private readonly roles: RolesService,
	) {}

	// Ids and names for role pickers. Any signed-in user, like master link options.
	@Get("options")
	options(@Query(new ZodPipe(optionsQuerySchema)) query: OptionsQuery) {
		return this.roles.options(this.cls.get<string>("companyId"), query);
	}

	// Every role, for screens that need them all at once (the permissions matrix, a user's role checkboxes).
	@Get()
	@RequirePermission("core", "read")
	list() {
		return this.roles.list(this.cls.get<string>("companyId"));
	}

	// The list screen's route: one page, filtered and sorted in the database.
	@Get("page")
	@RequirePermission("core", "read")
	page(@Query(new ZodPipe(listPageQuerySchema)) query: ListPageQuery) {
		return this.roles.page(this.cls.get<string>("companyId"), query);
	}

	@Get(":id")
	@RequirePermission("core", "read")
	find(@Param("id", ParseUUIDPipe) id: string) {
		return this.roles.find(this.cls.get<string>("companyId"), id);
	}

	@Post()
	@HttpCode(200)
	@RequirePermission("core", "create")
	create(@Body(new ZodPipe(createRoleSchema)) body: CreateRoleInput) {
		return this.roles.create(this.cls.get<string>("companyId"), body.name, body.grants);
	}

	@Put(":id/permissions")
	@RequirePermission("core", "write")
	setPermissions(
		@Param("id", ParseUUIDPipe) id: string,
		@Body(new ZodPipe(setPermissionsSchema)) body: SetPermissionsInput,
	) {
		return this.roles.setPermissions(this.cls.get<string>("companyId"), id, body.grants);
	}
}
