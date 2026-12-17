import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Action, Resource } from "../shared";
import { ClsService } from "nestjs-cls";
import { PermissionsService } from "../modules/roles/permissions.service";
import { PERMISSION_KEY } from "./require-permission.decorator";

// Enforces @RequirePermission. Put it after AuthGuard in @UseGuards, so the company and user are already set.
@Injectable()
export class PermissionsGuard implements CanActivate {
	constructor(
		private readonly reflector: Reflector,
		private readonly cls: ClsService,
		private readonly permissions: PermissionsService,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const required = this.reflector.get<{ resource: Resource; action: Action }>(
			PERMISSION_KEY,
			context.getHandler(),
		);
		if (!required) {
			return true;
		}
		await this.permissions.assert(
			this.cls.get<string>("companyId"),
			this.cls.get<string>("userId"),
			required.resource,
			required.action,
		);
		return true;
	}
}
