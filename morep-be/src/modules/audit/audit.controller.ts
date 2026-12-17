import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermission } from "../../common/require-permission.decorator";
import { AuditService } from "../platform/audit.service";

// Read-only. Entries are written by the engines in the same transaction as the change they describe.
@Controller("audit")
@UseGuards(AuthGuard, PermissionsGuard)
export class AuditController {
	constructor(
		private readonly cls: ClsService,
		private readonly audit: AuditService,
	) {}

	@Get()
	@RequirePermission("core", "read")
	list(@Query("entityType") entityType: string, @Query("entityId") entityId: string) {
		return this.audit.listFor(this.cls.get<string>("companyId"), entityType, entityId);
	}
}
