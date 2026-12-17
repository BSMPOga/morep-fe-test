import { Global, Module } from "@nestjs/common";
import { JobsModule } from "../jobs/jobs.module";
import { MailModule } from "../mail/mail.module";
import { NotificationsController } from "./notifications.controller";
import { NotificationsScheduler } from "./notifications.scheduler";
import { NotificationsService } from "./notifications.service";

// Notifications and the bell (docs/modules/notifications.md). Global: the masters and the document routes fire them.
@Global()
@Module({
	imports: [MailModule, JobsModule],
	controllers: [NotificationsController],
	providers: [NotificationsService, NotificationsScheduler],
	exports: [NotificationsService],
})
export class NotificationsModule {}
