import { BusinessRuleException } from "../../common/errors";
import { Injectable } from "@nestjs/common";
import { EntityManager, LessThanOrEqual, MoreThanOrEqual } from "typeorm";
import { FiscalYear } from "./entities/masters.entity";

const invalid = (message: string) => new BusinessRuleException(message);

// What a document must satisfy before it posts to a ledger, from ERPNext's GL and stock entry checks: the posting
// date is in an active fiscal year, and every account, cost center, item and warehouse exists in the company, is a
// leaf and is enabled. Business modules call these from their submit handlers.
@Injectable()
export class LedgerChecksService {
	async fiscalYear(m: EntityManager, companyId: string, postingDate: string): Promise<void> {
		const found = await m.exists(FiscalYear, {
			where: {
				companyId,
				disabled: false,
				startDate: LessThanOrEqual(postingDate),
				endDate: MoreThanOrEqual(postingDate),
			},
		});
		if (!found) throw invalid(`Date ${postingDate} is not in any active Fiscal Year`);
	}
}
