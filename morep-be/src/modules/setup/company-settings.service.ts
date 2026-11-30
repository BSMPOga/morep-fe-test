import { BusinessRuleException, validationError } from "../../common/errors";
import { Injectable } from "@nestjs/common";
import { COMPANY_DEFAULT_ACCOUNTS, companySchema, type CompanyInput } from "../../shared";
import { DataSource } from "typeorm";
import { Company } from "../company/entities/company.entity";
import { Account, CostCenter } from "./entities/masters.entity";

// The company's profile and defaults. Name and abbreviation are fixed after registration.
@Injectable()
export class CompanySettingsService {
	constructor(private readonly dataSource: DataSource) {}

	update(companyId: string, body: unknown): Promise<Company> {
		const parsed = companySchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input: CompanyInput = parsed.data;
		return this.dataSource.transaction(async (m) => {
			const company = await m.findOneOrFail(Company, {
				where: { id: companyId },
				lock: { mode: "pessimistic_write" },
			});
			if (input.currency !== company.currency) {
				const [used] = await m.query(
					`SELECT EXISTS (SELECT 1 FROM gl_entries WHERE "companyId" = $1) AS found`,
					[companyId],
				);
				if (used.found) {
					throw new BusinessRuleException(
						"Cannot change company's default currency, because there are existing transactions.",
					);
				}
			}
			for (const field of COMPANY_DEFAULT_ACCOUNTS) {
				const id = input[field];
				if (!id) continue;
				const account = await m.findOne(Account, { where: { companyId, id } });
				if (!account || account.isGroup) {
					throw new BusinessRuleException(`${field}: select a ledger account of this company`);
				}
			}
			for (const field of ["costCenterId", "roundOffCostCenterId", "depreciationCostCenterId"] as const) {
				const id = input[field];
				if (!id) continue;
				const center = await m.findOne(CostCenter, { where: { companyId, id } });
				if (!center || center.isGroup) {
					throw new BusinessRuleException(`${field}: select a ledger cost center of this company`);
				}
			}
			Object.assign(company, input);
			return m.save(Company, company);
		});
	}
}
