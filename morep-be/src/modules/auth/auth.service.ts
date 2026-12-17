import { BusinessRuleException } from "../../common/errors";
import { ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomUUID } from "node:crypto";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import type { CreateChildCompanyInput, LoginInput, RegisterInput } from "../../shared";
import { Company } from "../company/entities/company.entity";
import { RefreshToken } from "./entities/refresh-token.entity";
import { User } from "../users/entities/user.entity";
import { hashPassword, verifyPassword } from "../../core/password";
import { DataSource, EntityManager } from "typeorm";
import { AccessPayload } from "../../common/auth.guard";
import { env } from "../../config/env";
import { MailService } from "../mail/mail.service";
import { verifyEmailMessage } from "../mail/templates/verify-email";
import { CompanyTreeService } from "../roles/company-tree.service";
import { RolesService } from "../roles/roles.service";
import { UserRole } from "../roles/entities/user-role.entity";
import { abbreviate, seedCompanyDefaults } from "../setup/company-defaults";
import { seedWorkflows } from "../workflow/workflow-defaults";

export interface TokenPair {
	accessToken: string;
	refreshToken: string;
}

const ACCESS_TTL = "15m";
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

@Injectable()
export class AuthService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly mail: MailService,
		private readonly roles: RolesService,
		private readonly tree: CompanyTreeService,
		private readonly jwt: JwtService,
		@InjectRepository(Company) private readonly companies: Repository<Company>,
		@InjectRepository(User) private readonly users: Repository<User>,
		@InjectRepository(RefreshToken) private readonly refreshTokens: Repository<RefreshToken>,
	) {}

	// Creates the company and its admin user. The user must verify the email before logging in.
	async register(input: RegisterInput): Promise<{ companyId: string }> {
		const emailTaken = await this.users.exists({ where: { email: input.email } });
		if (emailTaken) {
			throw new BusinessRuleException("Email is already registered");
		}
		const companyTaken = await this.companies.exists({ where: { name: input.companyName } });
		if (companyTaken) {
			throw new BusinessRuleException("Company name is already registered");
		}
		const passwordHash = await hashPassword(input.password);
		return this.dataSource.transaction(async (manager) => {
			const { company, systemManagerId } = await this.createCompany(manager, input, null);
			const user = await manager.save(
				manager.create(User, {
					companyId: company.id,
					firstName: input.firstName,
					lastName: input.lastName,
					email: input.email,
					passwordHash,
				}),
			);
			// The registering admin gets every permission. Sent inside the transaction, with the verification email.
			await manager.save(
				manager.create(UserRole, { companyId: company.id, userId: user.id, roleId: systemManagerId }),
			);
			await this.sendVerification(user, input.companyName);
			return { companyId: company.id };
		});
	}

	// A company with its defaults, roles and workflows. A child company's System Managers come from its parents
	// (docs/modules/multi-company.md), so the caller runs CompanyTreeService.sync afterwards.
	async createCompany(
		manager: EntityManager,
		input: CreateChildCompanyInput,
		parentCompanyId: string | null,
	): Promise<{ company: Company; systemManagerId: string }> {
		if (await manager.exists(Company, { where: { name: input.companyName } })) {
			throw new BusinessRuleException("Company name is already registered");
		}
		const company = await manager.save(
			manager.create(Company, {
				name: input.companyName,
				country: input.country,
				currency: input.currency,
				abbr: abbreviate(input.companyName),
				parentCompanyId,
			}),
		);
		await seedCompanyDefaults(manager, company);
		const systemManagerId = await this.roles.seedDefaults(manager, company.id);
		// The order approval workflows draw on the roles, so they come after them.
		await seedWorkflows(manager, company.id);
		return { company, systemManagerId };
	}

	// A new token pair for another company the user belongs to, remembered as the company login opens.
	async switchCompany(userId: string, companyId: string): Promise<TokenPair> {
		await this.tree.assertMember(companyId, userId);
		await this.users.update(userId, { companyId });
		return this.issue(await this.users.findOneByOrFail({ id: userId }));
	}

	// Emails a link that verifies the user's address. Callers send it inside their transaction, so a failed send rolls back.
	async sendVerification(user: User, companyName: string): Promise<void> {
		const verifyToken = await this.jwt.signAsync({ sub: user.id, purpose: "verify" }, { expiresIn: "1d" });
		const link = `${env.FRONTEND_URL}/verify-email?token=${encodeURIComponent(verifyToken)}`;
		await this.mail.send(verifyEmailMessage(user.email, companyName, link));
	}

	async verifyEmail(token: string): Promise<void> {
		const payload = await this.verifyPurpose(token, "verify");
		await this.users.update(payload.sub, { emailVerifiedAt: new Date() });
	}

	async login(input: LoginInput): Promise<TokenPair> {
		const user = await this.users.findOne({ where: { email: input.email } });
		if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
			throw new UnauthorizedException("Invalid email or password");
		}
		if (!user.emailVerifiedAt) {
			throw new ForbiddenException("Email is not verified");
		}
		return this.issue(user);
	}

	// Rotates the refresh token: the presented one is revoked and a new pair is issued.
	async refresh(token: string): Promise<TokenPair> {
		await this.verifyPurpose(token, "refresh");
		const row = await this.refreshTokens.findOne({ where: { tokenHash: sha256(token) } });
		if (!row || row.revokedAt || row.expiresAt < new Date()) {
			throw new UnauthorizedException("Refresh token is invalid");
		}
		await this.refreshTokens.update(row.id, { revokedAt: new Date() });
		const user = await this.users.findOneOrFail({ where: { id: row.userId } });
		return this.issue(user);
	}

	// Opens the company the user last worked in, or another one they belong to if that membership is gone.
	private async issue(user: User): Promise<TokenPair> {
		let companyId = user.companyId;
		if (!(await this.tree.isMember(companyId, user.id))) {
			const other = (await this.tree.mine(user.id))[0];
			if (!other) throw new ForbiddenException("You do not belong to any company");
			companyId = other.id;
			await this.users.update(user.id, { companyId });
		}
		const payload: AccessPayload = { sub: user.id, companyId };
		const accessToken = await this.jwt.signAsync(payload, { expiresIn: ACCESS_TTL });
		const refreshToken = await this.jwt.signAsync(
			{ sub: user.id, purpose: "refresh", jti: randomUUID() },
			{ expiresIn: REFRESH_TTL_SECONDS },
		);
		await this.refreshTokens.save(
			this.refreshTokens.create({
				companyId,
				userId: user.id,
				tokenHash: sha256(refreshToken),
				expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
			}),
		);
		return { accessToken, refreshToken };
	}

	private async verifyPurpose(token: string, purpose: string): Promise<{ sub: string }> {
		try {
			const payload = await this.jwt.verifyAsync<{ sub: string; purpose?: string }>(token);
			if (payload.purpose !== purpose) {
				throw new Error("wrong purpose");
			}
			return { sub: payload.sub };
		} catch {
			throw new UnauthorizedException("Token is invalid");
		}
	}
}
