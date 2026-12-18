import { ForbiddenException, Injectable } from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import { Company } from "../company/entities/company.entity";
import { Role } from "./entities/role.entity";
import { UserRole } from "./entities/user-role.entity";

// The company tree and inherited System Managers (docs/modules/multi-company.md).
@Injectable()
export class CompanyTreeService {
	constructor(private readonly dataSource: DataSource) {}

	// The company and every company below it, parents before children.
	async subtree(
		m: EntityManager,
		companyId: string,
	): Promise<{ id: string; parentCompanyId: string | null }[]> {
		return m.query(
			`WITH RECURSIVE down AS (
				SELECT id, "parentCompanyId", 0 AS depth FROM companies WHERE id = $1
				UNION ALL SELECT c.id, c."parentCompanyId", d.depth + 1 FROM companies c JOIN down d ON c."parentCompanyId" = d.id
			) SELECT id, "parentCompanyId" FROM down ORDER BY depth`,
			[companyId],
		);
	}

	async root(m: EntityManager, companyId: string): Promise<string> {
		const [row] = await m.query(
			`WITH RECURSIVE up AS (
				SELECT id, "parentCompanyId" FROM companies WHERE id = $1
				UNION ALL SELECT c.id, c."parentCompanyId" FROM companies c JOIN up ON c.id = up."parentCompanyId"
			) SELECT id FROM up WHERE "parentCompanyId" IS NULL`,
			[companyId],
		);
		return row.id;
	}

	async isBelow(m: EntityManager, ancestorId: string, companyId: string): Promise<boolean> {
		return (await this.subtree(m, ancestorId)).some((row) => row.id === companyId && row.id !== ancestorId);
	}

	isMember(companyId: string, userId: string, m: EntityManager = this.dataSource.manager): Promise<boolean> {
		return m.existsBy(UserRole, { companyId, userId });
	}

	async assertMember(companyId: string, userId: string, m?: EntityManager): Promise<void> {
		if (!(await this.isMember(companyId, userId, m))) {
			throw new ForbiddenException("You are not a member of this company");
		}
	}

	async isSystemManager(m: EntityManager, companyId: string, userId: string): Promise<boolean> {
		return m
			.createQueryBuilder(UserRole, "ur")
			.innerJoin(Role, "r", "r.id = ur.roleId AND r.isSystem")
			.where("ur.companyId = :companyId AND ur.userId = :userId", { companyId, userId })
			.getExists();
	}

	// Rebuilds the inherited System Manager rows of the whole tree the company is in. Run inside the transaction that
	// changed roles or companies. The root company's row is locked, so two rebuilds of one tree do not interleave.
	async sync(m: EntityManager, companyId: string): Promise<void> {
		const rootId = await this.root(m, companyId);
		await m.query(`SELECT id FROM companies WHERE id = $1 FOR UPDATE`, [rootId]);
		const tree = await this.subtree(m, rootId);
		if (tree.length === 1) return;
		const ids = tree.map((row) => row.id);
		await m.delete(UserRole, { companyId: In(ids), inherited: true });

		const managerRoles = await m.find(Role, { where: { companyId: In(ids), isSystem: true } });
		const managerRole = new Map(managerRoles.map((role) => [role.companyId, role.id]));
		const holders = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
		for (const row of await m.find(UserRole, {
			where: { roleId: In(managerRoles.map((role) => role.id)) },
		})) {
			holders.get(row.companyId)?.add(row.userId);
		}
		const added: Partial<UserRole>[] = [];
		for (const company of tree) {
			const roleId = managerRole.get(company.id);
			if (!company.parentCompanyId || !roleId) continue;
			const mine = holders.get(company.id) as Set<string>;
			for (const userId of holders.get(company.parentCompanyId) ?? []) {
				if (mine.has(userId)) continue;
				mine.add(userId);
				added.push({ companyId: company.id, userId, roleId, inherited: true });
			}
		}
		if (added.length) await m.createQueryBuilder().insert().into(UserRole).values(added).orIgnore().execute();
	}

	// Companies the user belongs to, by name.
	async mine(userId: string): Promise<Company[]> {
		return this.dataSource
			.getRepository(Company)
			.createQueryBuilder("c")
			.where(`EXISTS (SELECT 1 FROM user_roles ur WHERE ur."companyId" = c.id AND ur."userId" = :userId)`, {
				userId,
			})
			.orderBy("c.name", "ASC")
			.getMany();
	}
}
