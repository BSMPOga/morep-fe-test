import { BusinessRuleException, ValidationException } from "../../common/errors";
import { Injectable, NotFoundException } from "@nestjs/common";
import {
	likePattern,
	type AddExistingUserInput,
	type InviteUserInput,
	type ListPageQuery,
	type OptionsQuery,
	type UpdateUserInput,
} from "../../shared";
import { DataSource, EntityManager, In } from "typeorm";
import { hashPassword } from "../../core/password";
import { AuthService } from "../auth/auth.service";
import { Company } from "../company/entities/company.entity";
import { Role } from "../roles/entities/role.entity";
import { UserRole } from "../roles/entities/user-role.entity";
import { CompanyTreeService } from "../roles/company-tree.service";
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
	// Every role here is a System Manager role inherited from a parent company (docs/modules/multi-company.md).
	inherited: boolean;
}

// Users who belong to the company: those holding a role in it.
const MEMBER = `EXISTS (SELECT 1 FROM user_roles ur WHERE ur."userId" = user.id AND ur."companyId" = :companyId)`;

@Injectable()
export class UsersService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly roles: RolesService,
		private readonly auth: AuthService,
		private readonly tree: CompanyTreeService,
	) {}

	async list(companyId: string): Promise<UserView[]> {
		const users = await this.dataSource
			.getRepository(User)
			.createQueryBuilder("user")
			.where(MEMBER, { companyId })
			.orderBy("user.email", "ASC")
			.getMany();
		return this.views(companyId, users);
	}

	// One page of the list screen. Filters: fullName and email match part of the text; status is Active or Awaiting
	// verification.
	async page(companyId: string, query: ListPageQuery): Promise<{ rows: UserView[]; total: number }> {
		const qb = this.dataSource
			.getRepository(User)
			.createQueryBuilder("user")
			.where(MEMBER, { companyId });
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
		const user = await this.member(this.dataSource.manager, companyId, id);
		return (await this.views(companyId, [user]))[0];
	}

	// A user picker's search, by name or email.
	async options(companyId: string, query: OptionsQuery): Promise<{ id: string; name: string }[]> {
		const qb = this.dataSource
			.getRepository(User)
			.createQueryBuilder("user")
			.where(MEMBER, { companyId });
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
		return users.map((user) => {
			const mine = links.filter((link) => link.userId === user.id);
			return {
			id: user.id,
			firstName: user.firstName,
			lastName: user.lastName,
			fullName: displayName(user),
			email: user.email,
			verified: user.emailVerifiedAt !== null,
			createdAt: user.createdAt,
			roles: mine
				.map((link) => roleById.get(link.roleId))
				.filter((role): role is Role => role !== undefined)
				.map((role) => ({ id: role.id, name: role.name })),
			inherited: mine.length > 0 && mine.every((link) => link.inherited),
		};
		});
	}

	// A user of the company, or 404.
	private async member(m: EntityManager, companyId: string, userId: string, lock = false): Promise<User> {
		const user = await m.findOne(User, {
			where: { id: userId },
			...(lock ? { lock: { mode: "pessimistic_write" as const } } : {}),
		});
		if (!user || !(await this.tree.isMember(companyId, userId, m))) throw new NotFoundException("User not found");
		return user;
	}

	// Adds a user who already belongs to a company in the same tree (docs/modules/multi-company.md, rule 6).
	async addExisting(companyId: string, input: AddExistingUserInput): Promise<{ id: string; email: string }> {
		return this.dataSource.transaction(async (m) => {
			const user = await m.findOneBy(User, { email: input.email });
			const sameTree = user ? await this.inTree(m, await this.tree.root(m, companyId), user.id) : false;
			if (!user || !sameTree) throw new BusinessRuleException("Email is already registered");
			if (await m.existsBy(UserRole, { companyId, userId: user.id, inherited: false })) {
				throw new BusinessRuleException("User is already a member of this company");
			}
			await this.roles.assertInCompany(m, companyId, input.roleIds);
			await m.delete(UserRole, { companyId, userId: user.id });
			await m.save(input.roleIds.map((roleId) => m.create(UserRole, { companyId, userId: user.id, roleId })));
			await this.tree.sync(m, companyId);
			return { id: user.id, email: user.email };
		});
	}

	private async inTree(m: EntityManager, rootId: string, userId: string): Promise<boolean> {
		const ids = (await this.tree.subtree(m, rootId)).map((row) => row.id);
		return m.existsBy(UserRole, { userId, companyId: In(ids) });
	}

	// Removes the user from the company, not from the system (docs/modules/multi-company.md, rule 7).
	async removeMembership(companyId: string, userId: string): Promise<void> {
		await this.dataSource.transaction(async (m) => {
			await this.member(m, companyId, userId, true);
			if (!(await m.existsBy(UserRole, { companyId, userId, inherited: false }))) {
				throw new BusinessRuleException("This user's access is inherited from a parent company");
			}
			const companies = await m
				.createQueryBuilder(UserRole, "ur")
				.select("DISTINCT ur.companyId", "companyId")
				.where("ur.userId = :userId", { userId })
				.getRawMany<{ companyId: string }>();
			if (companies.length <= 1) throw new BusinessRuleException("A user must belong to at least one company");
			await m.delete(UserRole, { companyId, userId, inherited: false });
			await this.tree.sync(m, companyId);
			await this.assertManagerLeft(m, companyId);
		});
	}

	// A company always keeps at least one System Manager, inherited ones included.
	private async assertManagerLeft(m: EntityManager, companyId: string): Promise<void> {
		const systemManagerId = await this.roles.systemManagerId(companyId);
		if (systemManagerId && !(await m.existsBy(UserRole, { companyId, roleId: systemManagerId }))) {
			throw new BusinessRuleException(`A company needs at least one ${SYSTEM_MANAGER}`);
		}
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
			await this.tree.sync(m, companyId);
			await this.auth.sendVerification(user, company.name);
			return { id: user.id, email: user.email };
		});
	}

	async update(companyId: string, userId: string, input: UpdateUserInput): Promise<void> {
		await this.member(this.dataSource.manager, companyId, userId);
		await this.dataSource.getRepository(User).update({ id: userId }, input);
	}

	// Replaces the user's own roles in the company; inherited ones come back from the tree. A company always keeps at
	// least one System Manager.
	async setRoles(companyId: string, userId: string, roleIds: string[]): Promise<void> {
		await this.dataSource.transaction(async (m) => {
			await this.member(m, companyId, userId, true);
			await this.roles.assertInCompany(m, companyId, roleIds);
			await m.delete(UserRole, { companyId, userId });
			await m.save(roleIds.map((roleId) => m.create(UserRole, { companyId, userId, roleId })));
			await this.tree.sync(m, companyId);
			await this.assertManagerLeft(m, companyId);
		});
	}
}
