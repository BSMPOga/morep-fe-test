import { Injectable } from "@nestjs/common";
import { preferencesSchema, type PreferencesInput } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, LessThanOrEqual } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { CurrencyExchange } from "./entities/masters.entity";
import { CompanyPreferences } from "./entities/preferences.entity";

const DEFAULTS = {
	salesOrderApproval: "None",
	salesOrderApprovalAmount: null,
	exchangeRateSource: "Manual",
	enforceCreditLimit: true,
} as const;

// The company's preferences and the exchange rates they may draw on.
@Injectable()
export class PreferencesService {
	constructor(private readonly dataSource: DataSource) {}

	// The saved preferences, or the defaults for a company that never changed them.
	async get(companyId: string, m: EntityManager = this.dataSource.manager): Promise<CompanyPreferences> {
		return (
			(await m.findOneBy(CompanyPreferences, { companyId })) ??
			m.create(CompanyPreferences, { companyId, ...DEFAULTS })
		);
	}

	// Validates and saves a change. The caller has checked who may change which field.
	async update(companyId: string, body: unknown): Promise<CompanyPreferences> {
		const parsed = preferencesSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input: PreferencesInput = parsed.data;
		return this.dataSource.transaction(async (m) => {
			const preferences = await this.get(companyId, m);
			Object.assign(preferences, {
				...input,
				...(input.salesOrderApprovalAmount !== undefined
					? {
							salesOrderApprovalAmount: input.salesOrderApprovalAmount
								? new Decimal(input.salesOrderApprovalAmount)
								: null,
						}
					: {}),
			});
			if (preferences.salesOrderApproval === "Above Amount" && !preferences.salesOrderApprovalAmount?.gt(0)) {
				throw new BusinessRuleException("Enter the amount above which sales orders need approval");
			}
			return m.save(CompanyPreferences, preferences);
		});
	}

	// The latest rate for a pair on or before a date, for buying or selling. Null when there is none.
	async exchangeRate(
		m: EntityManager,
		companyId: string,
		from: string,
		to: string,
		date: string,
		side: "buying" | "selling",
	): Promise<Decimal | null> {
		const row = await m.findOne(CurrencyExchange, {
			where: {
				companyId,
				fromCurrency: from,
				toCurrency: to,
				date: LessThanOrEqual(date),
				...(side === "buying" ? { forBuying: true } : { forSelling: true }),
			},
			order: { date: "DESC" },
		});
		return row?.exchangeRate ?? null;
	}
}
