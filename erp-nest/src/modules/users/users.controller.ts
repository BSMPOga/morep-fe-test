import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards, HttpCode } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import {
	inviteUserSchema,
	setUserRolesSchema,
	updateUserSchema,
	type InviteUserInput,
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
	async options() {
		const users = await this.users.list(this.cls.get<string>("companyId"));
		return users.map((user) => ({ id: user.id, name: user.fullName }));
	}

	@Get()
	@RequirePermission("core", "read")
	list() {
		return this.users.list(this.cls.get<string>("companyId"));
	}

	@Post()
	@HttpCode(200)
	@RequirePermission("core", "create")
	invite(@Body(new ZodPipe(inviteUserSchema)) body: InviteUserInput) {
		return this.users.invite(this.cls.get<string>("companyId"), body);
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
