import { apiRequest } from "../../api/client";

export interface Company extends Record<string, unknown> {
	id: string;
	name: string;
	abbr: string;
	country: string;
	currency: string;
	plan: string;
	taxId: string | null;
	createdAt: string;
}

export const getCompany = () => apiRequest<Company>("/company", { auth: true });
export const updateCompany = (body: Record<string, unknown>) =>
	apiRequest<Company>("/company", { auth: true, method: "PUT", body });
