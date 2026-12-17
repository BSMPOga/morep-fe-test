import { Module } from "@nestjs/common";
import { MailModule } from "../mail/mail.module";
import { PlatformModule } from "../platform/platform.module";
import { WorkflowController } from "./workflow.controller";
import { WorkflowService } from "./workflow.service";

// Workflows on submittable documents (docs/modules/workflow.md). The masters themselves are served by setup.
@Module({
	imports: [PlatformModule, MailModule],
	controllers: [WorkflowController],
	providers: [WorkflowService],
	exports: [WorkflowService],
})
export class WorkflowModule {}
