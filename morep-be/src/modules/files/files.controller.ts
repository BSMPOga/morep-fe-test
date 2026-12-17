import {
	Body,
	Controller,
	Delete,
	Get,
	HttpCode,
	Param,
	ParseUUIDPipe,
	Post,
	Query,
	UploadedFile,
	UseGuards,
	UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermission } from "../../common/require-permission.decorator";
import { FilesService, MAX_UPLOAD_BYTES } from "./files.service";

// Any signed-in user can upload and read files of their company. Deleting one needs core delete.
@Controller("files")
@UseGuards(AuthGuard, PermissionsGuard)
export class FilesController {
	constructor(
		private readonly cls: ClsService,
		private readonly files: FilesService,
	) {}

	@Post()
	@HttpCode(200)
	@UseInterceptors(
		FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES } }),
	)
	upload(@UploadedFile() file: Express.Multer.File, @Body() body: { doctype?: string; docName?: string }) {
		const attach =
			body.doctype && body.docName ? { doctype: body.doctype, docName: body.docName } : undefined;
		return this.files.upload(this.companyId(), this.actorId(), file, attach);
	}

	@Get()
	list(@Query("doctype") doctype?: string, @Query("docName") docName?: string) {
		const attach = doctype && docName ? { doctype, docName } : undefined;
		return this.files.list(this.companyId(), attach);
	}

	@Get(":id")
	url(@Param("id", ParseUUIDPipe) id: string) {
		return this.files.url(this.companyId(), id);
	}

	@Delete(":id")
	@HttpCode(200)
	@RequirePermission("core", "delete")
	async remove(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
		await this.files.remove(this.companyId(), id);
	}

	private companyId(): string {
		return this.cls.get<string>("companyId");
	}

	private actorId(): string {
		return this.cls.get<string>("userId");
	}
}
