import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { env } from "../../config/env";
import { JobsService } from "../jobs/jobs.service";
import { today } from "../transactions/document-tables";
import { NotificationsService } from "./notifications.service";

const JOB = "notifications.daily";
const EVERY_MS = 60 * 60 * 1000;

// Date notifications (Days Before / Days After): every hour, each company with one not yet run today gets a job on its
// own queue; the job sends them, and each runs once per day.
@Injectable()
export class NotificationsScheduler implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(NotificationsScheduler.name);
	private timer?: NodeJS.Timeout;

	constructor(
		private readonly jobs: JobsService,
		private readonly cls: ClsService,
		private readonly notifications: NotificationsService,
	) {}

	onModuleInit() {
		this.jobs.register(JOB, async (data) => {
			await this.notifications.daily(this.cls.get<string>("companyId"), (data as { date: string }).date);
		});
		if (env.JOBS_WORKER !== "true" || env.NOTIFICATION_SCHEDULER !== "true") return;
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
			for (const companyId of await this.notifications.companiesDue(date)) {
				await this.jobs.enqueue(JOB, companyId, { date });
			}
		} catch (error) {
			this.logger.error(`Could not queue date notifications: ${String(error)}`);
		}
	}
}
