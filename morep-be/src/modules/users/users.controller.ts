import {
	Body,
	Controller,
	Delete,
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
	addExistingUserSchema,
	inviteUserSchema,
	listPageQuerySchema,
	optionsQuerySchema,
	setUserRolesSchema,
	updateUserSchema,
	type AddExistingUserInput,
	type InviteUserInput,
	type ListPageQuery,
	type OptionsQuery,
	type SetUserRolesInput,
	type UpdateUserInput,
} from "../../shared";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermission } from "../../common/require-permission.decorator";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { PermissionsService } from "../roles/permissions.service";
import { UsersService } from "./users.service";

@Controller("users")
@UseGuards(AuthGuard, PermissionsGuard)
export class UsersController {
	constructor(
		private readonly cls: ClsService,
		private readonly users: UsersService,
		private readonly permissions: PermissionsService,
	) {}

	// What the signed-in user may do. Only needs a valid token, so every user can ask.
	@Get("me/permissions")
	@UseGuards(AuthGuard)
	myPermissions() {
		return this.permissions.grantsFor(this.cls.get<string>("companyId"), this.cls.get<string>("userId"));
	}

	// Ids and names for user pickers (a maintenance team's members). Any signed-in user, like master link options.
	@Get("options")
	@UseGuards(AuthGuard)
	options(@Query(new ZodPipe(optionsQuerySchema)) query: OptionsQuery) {
		return this.users.options(this.cls.get<string>("companyId"), query);
	}

	@Get()
	@RequirePermission("core", "read")
	list() {
		return this.users.list(this.cls.get<string>("companyId"));
	}

	// The list screen's route: one page, filtered and sorted in the database.
	@Get("page")
	@RequirePermission("core", "read")
	page(@Query(new ZodPipe(listPageQuerySchema)) query: ListPageQuery) {
		return this.users.page(this.cls.get<string>("companyId"), query);
	}

	@Get(":id")
	@RequirePermission("core", "read")
	find(@Param("id", ParseUUIDPipe) id: string) {
		return this.users.find(this.cls.get<string>("companyId"), id);
	}

	@Post()
	@HttpCode(200)
	@RequirePermission("core", "create")
	invite(@Body(new ZodPipe(inviteUserSchema)) body: InviteUserInput) {
		return this.users.invite(this.cls.get<string>("companyId"), body);
	}

	// A user from another company of the same tree (docs/modules/multi-company.md).
	@Post("add-existing")
	@HttpCode(200)
	@RequirePermission("core", "create")
	addExisting(@Body(new ZodPipe(addExistingUserSchema)) body: AddExistingUserInput) {
		return this.users.addExisting(this.cls.get<string>("companyId"), body);
	}

	// Removes the user from the current company only.
	@Delete(":id/membership")
	@RequirePermission("core", "delete")
	async removeMembership(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
		await this.users.removeMembership(this.cls.get<string>("companyId"), id);
	}

	@Put(":id")
	@RequirePermission("core", "write")
	update(@Param("id", ParseUUIDPipe) id: string, @Body(new ZodPipe(updateUserSchema)) body: UpdateUserInput) {
		return this.users.update(this.cls.get<string>("companyId"), id, body);
	}

	@Put(":id/roles")
	@RequirePermission("core", "write")
	setRoles(
		@Param("id", ParseUUIDPipe) id: string,
		@Body(new ZodPipe(setUserRolesSchema)) body: SetUserRolesInput,
	) {
		return this.users.setRoles(this.cls.get<string>("companyId"), id, body.roleIds);
	}
}
