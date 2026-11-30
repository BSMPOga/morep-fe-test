import { BusinessRuleException } from "../../common/errors";
import { Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DataSource } from "typeorm";
import { JobsService } from "../jobs/jobs.service";
import { DocumentLifecycleService } from "../platform/document-lifecycle.service";
import { CloudinaryService } from "./cloudinary.service";
import { CompanyFile } from "./entities/company-file.entity";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME_TYPES = [
	"application/pdf",
	"image/png",
	"image/jpeg",
	"image/webp",
	"text/csv",
	"text/plain",
];
const REMOTE_DELETE = "file.remote-delete";

export interface FileView {
	id: string;
	filename: string;
	mimeType: string;
	size: number;
	doctype: string | null;
	docName: string | null;
	createdAt: Date;
}

const view = (file: CompanyFile): FileView => ({
	id: file.id,
	filename: file.filename,
	mimeType: file.mimeType,
	size: file.size,
	doctype: file.doctype,
	docName: file.docName,
	createdAt: file.createdAt,
});

@Injectable()
export class FilesService implements OnModuleInit {
	constructor(
		private readonly dataSource: DataSource,
		private readonly cloudinary: CloudinaryService,
		private readonly jobs: JobsService,
		private readonly lifecycle: DocumentLifecycleService,
	) {}

	onModuleInit(): void {
		// Runs in the worker, inside the company that queued the delete.
		this.jobs.register(REMOTE_DELETE, async (data) => {
			const { publicId, resourceType } = data as { publicId: string; resourceType: string };
			await this.cloudinary.destroy(publicId, resourceType);
		});
	}

	async upload(
		companyId: string,
		actorId: string,
		file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
		attach?: { doctype: string; docName: string },
	): Promise<FileView> {
		if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
			throw new BusinessRuleException(`${file.mimetype} files are not accepted`);
		}
		if (attach) {
			// The file can only attach to a document of the same company.
			await this.lifecycle.find(companyId, attach.doctype, attach.docName);
		}
		// Company-prefixed public id: one company's files never share a folder with another's.
		const publicId = `${companyId}/${randomUUID()}`;
		const asset = await this.cloudinary.upload(file.buffer, file.originalname, file.mimetype, publicId);
		const saved = await this.dataSource.getRepository(CompanyFile).save(
			this.dataSource.getRepository(CompanyFile).create({
				companyId,
				publicId: asset.publicId,
				resourceType: asset.resourceType,
				version: asset.version,
				filename: file.originalname,
				mimeType: file.mimetype,
				size: file.size,
				doctype: attach?.doctype ?? null,
				docName: attach?.docName ?? null,
				uploadedBy: actorId,
			}),
		);
		return view(saved);
	}

	async list(companyId: string, attach?: { doctype: string; docName: string }): Promise<FileView[]> {
		const files = await this.dataSource.getRepository(CompanyFile).find({
			where: { companyId, ...(attach ? { doctype: attach.doctype, docName: attach.docName } : {}) },
			order: { createdAt: "DESC" },
		});
		return files.map(view);
	}

	// A signed delivery URL. The file must belong to the company.
	async url(
		companyId: string,
		id: string,
	): Promise<{ id: string; filename: string; mimeType: string; url: string }> {
		const file = await this.find(companyId, id);
		return {
			id: file.id,
			filename: file.filename,
			mimeType: file.mimeType,
			url: this.cloudinary.deliveryUrl(file.publicId, file.resourceType, file.version),
		};
	}

	// Deletes the row now and queues the Cloudinary delete. A failed Cloudinary call is retried by the job.
	async remove(companyId: string, id: string): Promise<void> {
		const file = await this.find(companyId, id);
		await this.dataSource.getRepository(CompanyFile).delete({ companyId, id });
		await this.jobs.enqueue(REMOTE_DELETE, companyId, {
			publicId: file.publicId,
			resourceType: file.resourceType,
		});
	}

	private async find(companyId: string, id: string): Promise<CompanyFile> {
		const file = await this.dataSource.getRepository(CompanyFile).findOne({ where: { companyId, id } });
		if (!file) {
			throw new NotFoundException("File not found");
		}
		return file;
	}
}
