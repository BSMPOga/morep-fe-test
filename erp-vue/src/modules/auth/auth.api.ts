import type { LoginInput, RegisterInput } from "../../shared";
import { apiRequest } from "../../api/client";
import type { TokenPair } from "../../session";

export type { TokenPair };

export const register = (input: RegisterInput) =>
	apiRequest<{ companyId: string }>("/auth/register", { body: input });

export const login = (input: LoginInput) => apiRequest<TokenPair>("/auth/login", { body: input });

export const verifyEmail = (token: string) => apiRequest<void>("/auth/verify-email", { body: { token } });
