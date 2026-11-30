import { z } from "zod";

// A person's first and last name, both required (ERPNext's User has them).
export const personName = {
	firstName: z.string().trim().min(1, "Enter a first name").max(140),
	lastName: z.string().trim().min(1, "Enter a last name").max(140),
};

export const registerSchema = z.object({
	...personName,
	companyName: z.string().trim().min(1),
	country: z.string().length(2),
	currency: z.string().length(3),
	email: z.email().transform((value) => value.toLowerCase()),
	password: z.string().min(8),
});

export const loginSchema = z.object({
	email: z.email().transform((value) => value.toLowerCase()),
	password: z.string().min(1),
});

export const tokenSchema = z.object({
	token: z.string().min(1),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type TokenInput = z.infer<typeof tokenSchema>;
