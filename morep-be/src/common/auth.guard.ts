import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ClsService } from "nestjs-cls";
import { DataSource } from "typeorm";
import { UserRole } from "../modules/roles/entities/user-role.entity";

export interface AccessPayload {
	sub: string;
	companyId: string;
}

// Verifies the access token and puts the company and user into request context. The user must still be a member of
// the token's company (docs/modules/multi-company.md), so removing someone takes effect at once.
@Injectable()
export class AuthGuard implements CanActivate {
	constructor(
		private readonly jwt: JwtService,
		private readonly cls: ClsService,
		private readonly dataSource: DataSource,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
		const token = request.headers.authorization?.replace(/^Bearer /, "");
		if (!token) {
			throw new UnauthorizedException();
		}
		let payload: AccessPayload;
		try {
			payload = await this.jwt.verifyAsync<AccessPayload>(token);
		} catch {
			throw new UnauthorizedException();
		}
		const member = await this.dataSource
			.getRepository(UserRole)
			.existsBy({ companyId: payload.companyId, userId: payload.sub });
		if (!member) {
			throw new UnauthorizedException();
		}
		this.cls.set("companyId", payload.companyId);
		this.cls.set("userId", payload.sub);
		return true;
	}
}
