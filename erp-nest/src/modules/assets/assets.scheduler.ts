import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { DataSource } from "typeorm";
import { env } from "../../config/env";
import { JobsService } from "../jobs/jobs.service";
import { today } from "../transactions/document-tables";
import { AssetsPostingService } from "./assets-posting.service";

const JOB = "assets.post-depreciation";
const EVERY_MS = 60 * 60 * 1000;

// Posts due depreciation without anyone asking, as ERPNext's daily run does: every hour, each company with a row due
// gets a job on its own queue, and the job posts that company's due rows.
@Injectable()
export class AssetsScheduler implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(AssetsScheduler.name);
	private timer?: NodeJS.Timeout;

	constructor(
		private readonly dataSource: DataSource,
		private readonly jobs: JobsService,
		private readonly cls: ClsService,
		private readonly posting: AssetsPostingService,
	) {}

	onModuleInit() {
		this.jobs.register(JOB, async (data) => {
			await this.posting.postDue(this.cls.get<string>("companyId"), (data as { date: string }).date);
		});
		if (env.JOBS_WORKER !== "true" || env.DEPRECIATION_SCHEDULER !== "true") return;
		this.timer = setInterval(() => void this.enqueueDue(), EVERY_MS);
		this.timer.unref();
		void this.enqueueDue();
	}

	onModuleDestroy() {
		clearInterval(this.timer);
	}

	private async enqueueDue() {
		try {
			const date = today();
			const companies: { companyId: string }[] = await this.dataSource.query(
				`SELECT DISTINCT a."companyId" FROM assets a JOIN documents d ON d.id = a.id
				 JOIN asset_depreciation_schedules s ON s."parentId" = a.id
				 WHERE d.docstatus = 1 AND a."disposalDate" IS NULL AND s."voucherNo" IS NULL AND s."scheduleDate" <= $1`,
				[date],
			);
			for (const { companyId } of companies) await this.jobs.enqueue(JOB, companyId, { date });
		} catch (error) {
			this.logger.error(`Could not queue depreciation: ${String(error)}`);
		}
	}
}
