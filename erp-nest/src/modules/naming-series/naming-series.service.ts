import { Injectable } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { NamingSeries } from "./entities/naming-series.entity";

@Injectable()
export class NamingSeriesService {
	// Returns the next voucher number for a key such as "JE-2026". Locks the counter row, so concurrent
	// postings in one company never get the same number. Must run inside the caller's transaction.
	async next(manager: EntityManager, companyId: string, key: string): Promise<string> {
		await manager
			.createQueryBuilder()
			.insert()
			.into(NamingSeries)
			.values({ companyId, key, currentValue: 0 })
			.orIgnore()
			.execute();

		const series = await manager
			.createQueryBuilder(NamingSeries, "s")
			.setLock("pessimistic_write")
			.where("s.companyId = :companyId AND s.key = :key", { companyId, key })
			.getOneOrFail();

		series.currentValue += 1;
		await manager.save(series);
		return `${key}-${String(series.currentValue).padStart(5, "0")}`;
	}
}
