import { describe, expect, it } from "vitest";
import { companyModulesSchema, createChildCompanySchema } from "./auth";

describe("multi-company schemas", () => {
	it("dedupes module toggles and refuses core and setup", () => {
		expect(companyModulesSchema.parse({ disabledModules: ["stock", "stock"] })).toEqual({
			disabledModules: ["stock"],
		});
		expect(companyModulesSchema.safeParse({ disabledModules: ["core"] }).success).toBe(false);
		expect(companyModulesSchema.safeParse({ disabledModules: ["setup"] }).success).toBe(false);
	});

	it("needs a name, a country and a currency for a child company", () => {
		expect(
			createChildCompanySchema.safeParse({ companyName: " ", country: "NG", currency: "NGN" }).success,
		).toBe(false);
		expect(createChildCompanySchema.parse({ companyName: "Branch", country: "NG", currency: "NGN" })).toEqual(
			{
				companyName: "Branch",
				country: "NG",
				currency: "NGN",
			},
		);
	});
});
