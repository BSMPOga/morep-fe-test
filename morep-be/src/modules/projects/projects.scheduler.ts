import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { env } from "../../config/env";
import { today } from "../transactions/document-tables";
import { ProjectHrService } from "./project-hr.service";

const EVERY_MS = 60 * 60 * 1000;

// Asks project users for their progress, as ERPNext's collect_project_status does: every hour, each project that
// collects progress and is due today (daily, or weekly on Mondays) gets its Project Update, once a day.
@Injectable()
export class ProjectsScheduler implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(ProjectsScheduler.name);
	private timer?: NodeJS.Timeout;

	constructor(private readonly hr: ProjectHrService) {}

	onModuleInit() {
		if (env.JOBS_WORKER !== "true" || env.PROJECT_UPDATE_SCHEDULER !== "true") return;
		this.timer = setInterval(() => void this.run(), EVERY_MS);
		this.timer.unref();
		void this.run();
	}

	onModuleDestroy() {
		clearInterval(this.timer);
	}

	async run() {
		try {
			for (const project of await this.hr.dueUpdates(today())) {
				await this.hr.requestUpdate(project.companyId, project.id, null);
			}
		} catch (error) {
			this.logger.error(`Project updates failed: ${(error as Error).message}`);
		}
	}
}
