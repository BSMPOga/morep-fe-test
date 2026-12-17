import { Body, Controller, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import {
	loginSchema,
	registerSchema,
	switchCompanySchema,
	tokenSchema,
	type LoginInput,
	type RegisterInput,
	type SwitchCompanyInput,
	type TokenInput,
} from "../../shared";
import { AuthGuard } from "../../common/auth.guard";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { AuthService } from "./auth.service";

@Controller("auth")
export class AuthController {
	constructor(
		private readonly auth: AuthService,
		private readonly cls: ClsService,
	) {}

	@Post("register")
	@HttpCode(200)
	register(@Body(new ZodPipe(registerSchema)) body: RegisterInput) {
		return this.auth.register(body);
	}

	@Post("verify-email")
	@HttpCode(200)
	async verifyEmail(@Body(new ZodPipe(tokenSchema)) body: TokenInput): Promise<void> {
		await this.auth.verifyEmail(body.token);
	}

	@Post("login")
	@HttpCode(200)
	login(@Body(new ZodPipe(loginSchema)) body: LoginInput) {
		return this.auth.login(body);
	}

	@Post("refresh")
	@HttpCode(200)
	refresh(@Body(new ZodPipe(tokenSchema)) body: TokenInput) {
		return this.auth.refresh(body.token);
	}

	// A token pair for another company the user belongs to (docs/modules/multi-company.md).
	@Post("switch-company")
	@HttpCode(200)
	@UseGuards(AuthGuard)
	switchCompany(@Body(new ZodPipe(switchCompanySchema)) body: SwitchCompanyInput) {
		return this.auth.switchCompany(this.cls.get<string>("userId"), body.companyId);
	}
}
