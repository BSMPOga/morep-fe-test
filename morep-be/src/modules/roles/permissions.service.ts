import { ForbiddenException, Injectable } from "@nestjs/common";
import type { Action, PermissionGrant, Resource } from "../../shared";
import { DataSource } from "typeorm";
import { Company } from "../company/entities/company.entity";
import { RolePermission } from "./entities/role-permission.entity";
import { UserRole } from "./entities/user-role.entity";

export const PERMISSION_DENIED = "You do not have permission to perform this action";

// Checks what a user may do, from the database on every call. A changed role applies to the next request.
// ponytail: one query per check. Add a per-request cache if a single request checks many permissions.
@Injectable()
export class PermissionsService {
	constructor(private readonly dataSource: DataSource) {}

	can(companyId: string, userId: string, resource: Resource, action: Action): Promise<boolean> {
		return (
			this.dataSource
				.getRepository(RolePermission)
				.createQueryBuilder("rp")
				.innerJoin(UserRole, "ur", "ur.roleId = rp.roleId")
				// A module switched off for the company is refused (docs/modules/multi-company.md).
				.innerJoin(Company, "c", "c.id = ur.companyId AND NOT (rp.resource = ANY(c.disabledModules))")
				.where("ur.userId = :userId AND ur.companyId = :companyId", { userId, companyId })
				.andWhere("rp.resource = :resource AND rp.action = :action", { resource, action })
				.getExists()
		);
	}

	async assert(companyId: string, userId: string, resource: Resource, action: Action): Promise<void> {
		if (!(await this.can(companyId, userId, resource, action))) {
			throw new ForbiddenException(PERMISSION_DENIED);
		}
	}

	// Everything a user may do in their company, grouped by resource. The web app uses it to show or hide screens.
	async grantsFor(companyId: string, userId: string): Promise<PermissionGrant[]> {
		const rows = await this.dataSource
			.getRepository(RolePermission)
			.createQueryBuilder("rp")
			.select("rp.resource", "resource")
			.addSelect("rp.action", "action")
			.innerJoin(UserRole, "ur", "ur.roleId = rp.roleId")
			.innerJoin(Company, "c", "c.id = ur.companyId AND NOT (rp.resource = ANY(c.disabledModules))")
			.where("ur.userId = :userId AND ur.companyId = :companyId", { userId, companyId })
			.getRawMany<{ resource: Resource; action: Action }>();

		const byResource = new Map<Resource, Action[]>();
		for (const row of rows) {
			const actions = byResource.get(row.resource) ?? [];
			if (!actions.includes(row.action)) {
				byResource.set(row.resource, [...actions, row.action]);
			}
		}
		return [...byResource].map(([resource, actions]) => ({ resource, actions }));
	}
}
