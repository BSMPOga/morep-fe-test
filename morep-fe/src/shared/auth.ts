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

// Multi-company (docs/modules/multi-company.md).
export const MODULE_TOGGLES = [
	"buying",
	"selling",
	"assets",
	"stock",
	"manufacturing",
	"projects",
	"accounts",
] as const;
export type ModuleToggle = (typeof MODULE_TOGGLES)[number];

export const switchCompanySchema = z.object({ companyId: z.uuid() });

export const createChildCompanySchema = registerSchema.pick({
	companyName: true,
	country: true,
	currency: true,
});

export const companyModulesSchema = z.object({
	disabledModules: z.array(z.enum(MODULE_TOGGLES)).transform((list) => [...new Set(list)]),
});

export interface CompanySummary {
	id: string;
	name: string;
	parentCompanyId: string | null;
	disabledModules: ModuleToggle[];
	current?: boolean;
}

export type SwitchCompanyInput = z.infer<typeof switchCompanySchema>;
export type CreateChildCompanyInput = z.infer<typeof createChildCompanySchema>;
export type CompanyModulesInput = z.infer<typeof companyModulesSchema>;

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type TokenInput = z.infer<typeof tokenSchema>;
