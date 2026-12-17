import { Controller, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { NotificationsService } from "./notifications.service";

// The signed-in user's bell (Frappe's Notification Log). Notifications themselves are /masters/Notification.
@Controller("notifications")
@UseGuards(AuthGuard)
export class NotificationsController {
	constructor(
		private readonly cls: ClsService,
		private readonly notifications: NotificationsService,
	) {}

	@Get()
	bell() {
		return this.notifications.bell(this.companyId(), this.userId());
	}

	@Post("read-all")
	@HttpCode(200)
	async readAll() {
		await this.notifications.markRead(this.companyId(), this.userId(), null);
		return this.bell();
	}

	@Post(":id/read")
	@HttpCode(200)
	async read(@Param("id") id: string) {
		await this.notifications.markRead(this.companyId(), this.userId(), id);
		return this.bell();
	}

	private companyId() {
		return this.cls.get<string>("companyId");
	}

	private userId() {
		return this.cls.get<string>("userId");
	}
}
