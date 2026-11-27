import { BusinessRuleException } from "../../common/errors";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { InviteUserInput, UpdateUserInput } from "../../shared";
import { DataSource } from "typeorm";
import { hashPassword } from "../../core/password";
import { AuthService } from "../auth/auth.service";
import { Company } from "../company/entities/company.entity";
import { Role } from "../roles/entities/role.entity";
import { UserRole } from "../roles/entities/user-role.entity";
import { RolesService } from "../roles/roles.service";
import { SYSTEM_MANAGER } from "../roles/default-roles";
import { displayName, User } from "./entities/user.entity";

export interface UserView {
	id: string;
	firstName: string | null;
	lastName: string | null;
	fullName: string;
	email: string;
	verified: boolean;
	createdAt: Date;
	roles: { id: string; name: string }[];
}

@Injectable()
export class UsersService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly roles: RolesService,
		private readonly auth: AuthService,
	) {}

	async list(companyId: string): Promise<UserView[]> {
		const users = await this.dataSource
			.getRepository(User)
			.find({ where: { companyId }, order: { email: "ASC" } });
		const links = await this.dataSource.getRepository(UserRole).find({ where: { companyId } });
		const roles = await this.dataSource.getRepository(Role).find({ where: { companyId } });
		const roleById = new Map(roles.map((role) => [role.id, role]));
		return users.map((user) => ({
			id: user.id,
			firstName: user.firstName,
			lastName: user.lastName,
			fullName: displayName(user),
			email: user.email,
			verified: user.emailVerifiedAt !== null,
			createdAt: user.createdAt,
			roles: links
				.filter((link) => link.userId === user.id)
				.map((link) => roleById.get(link.roleId))
				.filter((role): role is Role => role !== undefined)
				.map((role) => ({ id: role.id, name: role.name })),
		}));
	}

	// Creates a user who must verify their email, like the admin does at registration. The mail goes out inside
	// the transaction, so the user is not created if the email fails.
	async invite(companyId: string, input: InviteUserInput): Promise<{ id: string; email: string }> {
		return this.dataSource.transaction(async (m) => {
			if (await m.exists(User, { where: { email: input.email } })) {
				throw new BusinessRuleException("Email is already registered");
			}
			await this.roles.assertInCompany(m, companyId, input.roleIds);
			const company = await m.findOneByOrFail(Company, { id: companyId });
			const user = await m.save(
				m.create(User, {
					companyId,
					firstName: input.firstName,
					lastName: input.lastName,
					email: input.email,
					passwordHash: await hashPassword(input.password),
				}),
			);
			await m.save(input.roleIds.map((roleId) => m.create(UserRole, { companyId, userId: user.id, roleId })));
			await this.auth.sendVerification(user, company.name);
			return { id: user.id, email: user.email };
		});
	}

	async update(companyId: string, userId: string, input: UpdateUserInput): Promise<void> {
		const result = await this.dataSource.getRepository(User).update({ companyId, id: userId }, input);
		if (!result.affected) throw new NotFoundException("User not found");
	}

	// Replaces the user's roles. A company always keeps at least one System Manager.
	async setRoles(companyId: string, userId: string, roleIds: string[]): Promise<void> {
		await this.dataSource.transaction(async (m) => {
			const user = await m.findOne(User, {
				where: { companyId, id: userId },
				lock: { mode: "pessimistic_write" },
			});
			if (!user) {
				throw new NotFoundException("User not found");
			}
			await this.roles.assertInCompany(m, companyId, roleIds);

			const systemManagerId = await this.roles.systemManagerId(companyId);
			const current = await m.find(UserRole, { where: { companyId, userId } });
			const isSystemManager =
				systemManagerId !== null && current.some((link) => link.roleId === systemManagerId);
			if (isSystemManager && systemManagerId && !roleIds.includes(systemManagerId)) {
				const holders = await m.count(UserRole, { where: { companyId, roleId: systemManagerId } });
				if (holders <= 1) {
					throw new BusinessRuleException(`A company needs at least one ${SYSTEM_MANAGER}`);
				}
			}

			await m.delete(UserRole, { companyId, userId });
			await m.save(roleIds.map((roleId) => m.create(UserRole, { companyId, userId, roleId })));
		});
	}
}
