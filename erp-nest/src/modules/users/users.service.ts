import { BusinessRuleException, ValidationException } from "../../common/errors";
import { Injectable, NotFoundException } from "@nestjs/common";
import {
	likePattern,
	type InviteUserInput,
	type ListPageQuery,
	type OptionsQuery,
	type UpdateUserInput,
} from "../../shared";
import { DataSource, In } from "typeorm";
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
		return this.views(companyId, users);
	}

	// One page of the list screen. Filters: fullName and email match part of the text; status is Active or Awaiting
	// verification.
	async page(companyId: string, query: ListPageQuery): Promise<{ rows: UserView[]; total: number }> {
		const qb = this.dataSource
			.getRepository(User)
			.createQueryBuilder("user")
			.where("user.companyId = :companyId", { companyId });
		const { fullName, email, status, ...rest } = query.filters;
		const unknown = Object.keys(rest)[0];
		if (unknown)
			throw new ValidationException([{ field: unknown, message: "Users cannot be filtered by this field" }]);
		// The same text displayName shows: first and last name, or the email when both are blank.
		if (fullName) {
			qb.andWhere(
				`COALESCE(NULLIF(CONCAT_WS(' ', NULLIF(user.firstName, ''), NULLIF(user.lastName, '')), ''), user.email) ILIKE :fullName`,
				{ fullName: likePattern(fullName) },
			);
		}
		if (email) qb.andWhere("user.email ILIKE :email", { email: likePattern(email) });
		if (status === "Active") qb.andWhere("user.emailVerifiedAt IS NOT NULL");
		else if (status === "Awaiting verification") qb.andWhere("user.emailVerifiedAt IS NULL");
		else if (status)
			throw new ValidationException([{ field: "status", message: "Choose Active or Awaiting verification" }]);
		if (query.order === "name") qb.orderBy("user.email", "ASC").addOrderBy("user.id", "ASC");
		else {
			const direction = query.order === "oldest" ? "ASC" : "DESC";
			qb.orderBy("user.createdAt", direction).addOrderBy("user.id", direction);
		}
		const [users, total] = await qb.skip(query.offset).take(query.limit).getManyAndCount();
		return { rows: await this.views(companyId, users), total };
	}

	async find(companyId: string, id: string): Promise<UserView> {
		const user = await this.dataSource.getRepository(User).findOneBy({ companyId, id });
		if (!user) throw new NotFoundException("User not found");
		return (await this.views(companyId, [user]))[0];
	}

	// A user picker's search, by name or email.
	async options(companyId: string, query: OptionsQuery): Promise<{ id: string; name: string }[]> {
		const qb = this.dataSource
			.getRepository(User)
			.createQueryBuilder("user")
			.where("user.companyId = :companyId", { companyId });
		if (query.ids) qb.andWhere("user.id IN (:...ids)", { ids: query.ids });
		else if (query.q) {
			qb.andWhere("(CONCAT_WS(' ', user.firstName, user.lastName) ILIKE :q OR user.email ILIKE :q)", {
				q: likePattern(query.q),
			});
		}
		const users = await qb
			.orderBy("user.firstName", "ASC")
			.addOrderBy("user.lastName", "ASC")
			.addOrderBy("user.email", "ASC")
			.addOrderBy("user.id", "ASC")
			.skip(query.offset)
			.take(query.limit)
			.getMany();
		return users.map((user) => ({ id: user.id, name: displayName(user) }));
	}

	// Each user with their roles. Reads only the given users' role links.
	private async views(companyId: string, users: User[]): Promise<UserView[]> {
		const ids = users.map((user) => user.id);
		const links = ids.length
			? await this.dataSource.getRepository(UserRole).find({ where: { companyId, userId: In(ids) } })
			: [];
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
