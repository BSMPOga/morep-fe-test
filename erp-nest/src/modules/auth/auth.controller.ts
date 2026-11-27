import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import {
	loginSchema,
	registerSchema,
	tokenSchema,
	type LoginInput,
	type RegisterInput,
	type TokenInput,
} from "../../shared";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { AuthService } from "./auth.service";

@Controller("auth")
export class AuthController {
	constructor(private readonly auth: AuthService) {}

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
}
