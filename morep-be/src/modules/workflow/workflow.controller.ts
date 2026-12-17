import { Controller, Get, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { WorkflowService } from "./workflow.service";

// The inbox: documents waiting for one of the user's roles. Any signed-in user, for their own roles. Applying an
// action is a document route (POST /documents/:doctype/:name/workflow).
@Controller("workflow")
@UseGuards(AuthGuard)
export class WorkflowController {
	constructor(
		private readonly cls: ClsService,
		private readonly workflow: WorkflowService,
	) {}

	@Get("actions")
	inbox() {
		return this.workflow.inbox(this.cls.get<string>("companyId"), this.cls.get<string>("userId"));
	}
}
