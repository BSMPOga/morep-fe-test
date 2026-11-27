import { BusinessRuleException } from "../../common/errors";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { PermissionGrant } from "../../shared";
import { DataSource, EntityManager } from "typeorm";
import { DEFAULT_ROLES, SYSTEM_MANAGER } from "./default-roles";
import { Role } from "./entities/role.entity";
import { RolePermission } from "./entities/role-permission.entity";
import { UserRole } from "./entities/user-role.entity";

export interface RoleView {
	id: string;
	name: string;
	isSystem: boolean;
	createdAt?: Date;
	grants: PermissionGrant[];
}

// Flattens grants into one row per (resource, action). Duplicates collapse.
function rowsFor(companyId: string, roleId: string, grants: PermissionGrant[]): RolePermission[] {
	const seen = new Set<string>();
	const rows: RolePermission[] = [];
	for (const grant of grants) {
		for (const action of grant.actions) {
			const key = `${grant.resource}:${action}`;
			if (!seen.has(key)) {
				seen.add(key);
				rows.push(
					Object.assign(new RolePermission(), { companyId, roleId, resource: grant.resource, action }),
				);
			}
		}
	}
	return rows;
}

function toGrants(rows: RolePermission[]): PermissionGrant[] {
	const byResource = new Map<string, PermissionGrant>();
	for (const row of rows) {
		const grant = byResource.get(row.resource) ?? {
			resource: row.resource as PermissionGrant["resource"],
			actions: [],
		};
		grant.actions.push(row.action as PermissionGrant["actions"][number]);
		byResource.set(row.resource, grant);
	}
	return [...byResource.values()];
}

@Injectable()
export class RolesService {
	constructor(private readonly dataSource: DataSource) {}

	// Creates the default roles for a new company. Returns the System Manager role id, which the registering admin gets.
	async seedDefaults(manager: EntityManager, companyId: string): Promise<string> {
		let systemManagerId = "";
		for (const definition of DEFAULT_ROLES) {
			const role = await manager.save(
				manager.create(Role, { companyId, name: definition.name, isSystem: definition.system ?? false }),
			);
			await manager.save(rowsFor(companyId, role.id, definition.grants));
			if (definition.name === SYSTEM_MANAGER) {
				systemManagerId = role.id;
			}
		}
		return systemManagerId;
	}

	async list(companyId: string): Promise<RoleView[]> {
		const roles = await this.dataSource
			.getRepository(Role)
			.find({ where: { companyId }, order: { name: "ASC" } });
		const permissions = await this.dataSource.getRepository(RolePermission).find({ where: { companyId } });
		return roles.map((role) => ({
			id: role.id,
			name: role.name,
			isSystem: role.isSystem,
			createdAt: role.createdAt,
			grants: toGrants(permissions.filter((row) => row.roleId === role.id)),
		}));
	}

	async create(companyId: string, name: string, grants: PermissionGrant[]): Promise<RoleView> {
		return this.dataSource.transaction(async (m) => {
			const taken = await m.exists(Role, { where: { companyId, name } });
			if (taken) {
				throw new BusinessRuleException(`A role named "${name}" already exists`);
			}
			const role = await m.save(m.create(Role, { companyId, name, isSystem: false }));
			await m.save(rowsFor(companyId, role.id, grants));
			return {
				id: role.id,
				name: role.name,
				isSystem: false,
				grants: toGrants(rowsFor(companyId, role.id, grants)),
			};
		});
	}

	// Replaces a role's grants. System Manager is fixed, so it cannot be changed.
	async setPermissions(companyId: string, roleId: string, grants: PermissionGrant[]): Promise<RoleView> {
		return this.dataSource.transaction(async (m) => {
			const role = await m.findOne(Role, {
				where: { companyId, id: roleId },
				lock: { mode: "pessimistic_write" },
			});
			if (!role) {
				throw new NotFoundException("Role not found");
			}
			if (role.isSystem) {
				throw new BusinessRuleException(`${role.name} cannot be changed`);
			}
			await m.delete(RolePermission, { companyId, roleId });
			const rows = rowsFor(companyId, roleId, grants);
			if (rows.length) {
				await m.save(rows);
			}
			return { id: role.id, name: role.name, isSystem: false, grants: toGrants(rows) };
		});
	}

	// Checks that every role id belongs to the company. Used before assigning roles to a user.
	async assertInCompany(manager: EntityManager, companyId: string, roleIds: string[]): Promise<void> {
		const found = await manager.count(Role, { where: roleIds.map((id) => ({ companyId, id })) });
		if (found !== new Set(roleIds).size) {
			throw new BusinessRuleException("One or more roles do not exist in this company");
		}
	}

	async systemManagerId(companyId: string): Promise<string | null> {
		const role = await this.dataSource.getRepository(Role).findOne({ where: { companyId, isSystem: true } });
		return role?.id ?? null;
	}

	async userRoleIds(companyId: string, userId: string): Promise<string[]> {
		const rows = await this.dataSource.getRepository(UserRole).find({ where: { companyId, userId } });
		return rows.map((row) => row.roleId);
	}
}
