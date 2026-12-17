import { BusinessRuleException } from "../../common/errors";
import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { env } from "../../config/env";

export interface UploadedAsset {
	publicId: string;
	resourceType: string;
	version: number;
}

const API = "https://api.cloudinary.com/v1_1";
const DELIVERY = "https://res.cloudinary.com";

// Cloudinary over its HTTP API, with no SDK. Uploads and deletes are signed with the API secret, and delivery URLs
// are signed too, so an "authenticated" file cannot be fetched by guessing its URL.
@Injectable()
export class CloudinaryService {
	private readonly logger = new Logger(CloudinaryService.name);

	// Signature for an API request: sha1 of the sorted params followed by the secret.
	sign(params: Record<string, string | number>): string {
		const toSign = Object.keys(params)
			.sort()
			.map((key) => `${key}=${params[key]}`)
			.join("&");
		return createHash("sha1")
			.update(toSign + env.CLOUDINARY_API_SECRET)
			.digest("hex");
	}

	async upload(buffer: Buffer, filename: string, mimeType: string, publicId: string): Promise<UploadedAsset> {
		this.assertConfigured();
		const timestamp = Math.floor(Date.now() / 1000);
		const signature = this.sign({ public_id: publicId, timestamp, type: "authenticated" });

		const form = new FormData();
		form.append("file", new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
		form.append("public_id", publicId);
		form.append("type", "authenticated");
		form.append("timestamp", String(timestamp));
		form.append("api_key", env.CLOUDINARY_API_KEY);
		form.append("signature", signature);

		const body = await this.post<{ public_id: string; version: number; resource_type: string }>(
			`${API}/${env.CLOUDINARY_CLOUD_NAME}/auto/upload`,
			form,
		);
		return { publicId: body.public_id, resourceType: body.resource_type, version: body.version };
	}

	// A signed URL for an authenticated asset. Changing the secret or deleting the file revokes it.
	// Cloudinary's signature for the URL is the first 8 characters of url-safe base64 of sha1(path + secret).
	deliveryUrl(publicId: string, resourceType: string, version: number): string {
		const signature = createHash("sha1")
			.update(publicId + env.CLOUDINARY_API_SECRET)
			.digest("base64url")
			.slice(0, 8);
		return `${DELIVERY}/${env.CLOUDINARY_CLOUD_NAME}/${resourceType}/authenticated/s--${signature}--/v${version}/${publicId}`;
	}

	async destroy(publicId: string, resourceType: string): Promise<void> {
		this.assertConfigured();
		const timestamp = Math.floor(Date.now() / 1000);
		const form = new FormData();
		form.append("public_id", publicId);
		form.append("type", "authenticated");
		form.append("timestamp", String(timestamp));
		form.append("api_key", env.CLOUDINARY_API_KEY);
		form.append("signature", this.sign({ public_id: publicId, timestamp, type: "authenticated" }));
		await this.post(`${API}/${env.CLOUDINARY_CLOUD_NAME}/${resourceType}/destroy`, form);
	}

	private async post<T = unknown>(url: string, form: FormData): Promise<T> {
		const response = await fetch(url, { method: "POST", body: form });
		if (!response.ok) {
			// The storage provider's details stay in the log; the user gets something they can act on.
			this.logger.warn(
				`Cloudinary rejected ${url} with ${response.status}: ${await response.text().catch(() => "")}`,
			);
			throw new BusinessRuleException("The file could not be stored. Try again in a moment.");
		}
		return (await response.json()) as T;
	}

	private assertConfigured(): void {
		if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
			throw new BusinessRuleException("File storage is not configured");
		}
	}
}
