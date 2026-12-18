import { ref } from "vue";
import { apiRequest } from "../../api/client";
import { setSession, type TokenPair } from "../../session";
import type { CompanySummary, CreateChildCompanyInput, ModuleToggle } from "../../shared";

export interface Company extends Record<string, unknown> {
	id: string;
	name: string;
	abbr: string;
	country: string;
	currency: string;
	plan: string;
	taxId: string | null;
	parentCompanyId: string | null;
	disabledModules: ModuleToggle[];
	createdAt: string;
}

export const getCompany = () => apiRequest<Company>("/company", { auth: true });
export const updateCompany = (body: Record<string, unknown>) =>
	apiRequest<Company>("/company", { auth: true, method: "PUT", body });

// Multi-company (docs/modules/multi-company.md in morep-be).
// The companies the user can switch to, for the account menu. Reloaded after a company is added.
export const myCompanies = ref<CompanySummary[]>([]);
export async function loadMyCompanies(): Promise<void> {
	myCompanies.value = await apiRequest<CompanySummary[]>("/company/mine", { auth: true });
}
export const childCompanies = () => apiRequest<CompanySummary[]>("/company/children", { auth: true });
export const createChildCompany = (body: CreateChildCompanyInput) =>
	apiRequest<CompanySummary>("/company/children", { auth: true, body });
export const setCompanyModules = (id: string, disabledModules: ModuleToggle[]) =>
	apiRequest<CompanySummary>(`/company/${encodeURIComponent(id)}/modules`, {
		auth: true,
		method: "PUT",
		body: { disabledModules },
	});

// Opens another company: new tokens, then a fresh desk so every screen reloads for it.
export async function switchCompany(companyId: string): Promise<void> {
	setSession(await apiRequest<TokenPair>("/auth/switch-company", { auth: true, body: { companyId } }));
	window.location.assign("/desk/setup");
}
