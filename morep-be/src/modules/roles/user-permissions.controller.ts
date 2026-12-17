import { Controller, Get, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { UserPermissionsService } from "./user-permissions.service";

// The signed-in user's own user permissions, for the web forms' defaults. Managing them is /masters/User Permission.
@Controller("user-permissions")
@UseGuards(AuthGuard)
export class UserPermissionsController {
	constructor(
		private readonly cls: ClsService,
		private readonly userPermissions: UserPermissionsService,
	) {}

	@Get("mine")
	mine() {
		return this.userPermissions.mine(this.cls.get<string>("companyId"), this.cls.get<string>("userId"));
	}
}
