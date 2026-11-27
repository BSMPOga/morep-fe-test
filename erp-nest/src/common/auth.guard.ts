import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ClsService } from "nestjs-cls";

export interface AccessPayload {
	sub: string;
	companyId: string;
}

// Verifies the access token and puts the company and user into request context.
@Injectable()
export class AuthGuard implements CanActivate {
	constructor(
		private readonly jwt: JwtService,
		private readonly cls: ClsService,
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
		this.cls.set("companyId", payload.companyId);
		this.cls.set("userId", payload.sub);
		return true;
	}
}
