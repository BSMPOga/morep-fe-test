import { z } from "zod";
import { WORKFLOW_OPERATORS } from "./workflow";

// Notifications and the bell (docs/modules/notifications.md). The API and the web app share these; keep both copies
// the same.

export const NOTIFICATION_EVENTS = [
	"New",
	"Save",
	"Submit",
	"Cancel",
	"Value Change",
	"Days Before",
	"Days After",
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];
export const NOTIFICATION_CHANNELS = ["Email", "System Notification"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

const blank = z
	.string()
	.trim()
	.max(140)
	.nullish()
	.transform((value) => value || null);

export const notificationSchema = z.object({
	notificationName: z.string().trim().min(1).max(140),
	documentType: z.string().trim().min(1).max(140),
	event: z.enum(NOTIFICATION_EVENTS),
	channel: z.enum(NOTIFICATION_CHANNELS).default("Email"),
	enabled: z.boolean().default(true),
	subject: z.string().trim().min(1).max(500),
	message: z
		.string()
		.max(10000)
		.nullish()
		.transform((value) => value?.trim() || null),
	dateField: blank,
	days: z.coerce.number().int().min(0).max(365).default(0),
	valueChanged: blank,
	conditionField: blank,
	conditionOperator: z
		.enum(WORKFLOW_OPERATORS)
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	conditionValue: blank,
	recipients: z
		.array(
			z.object({
				receiverByField: blank,
				receiverByRoleId: z
					.uuid()
					.nullish()
					.or(z.literal(""))
					.transform((value) => value || null),
				email: blank,
			}),
		)
		.min(1, "Add at least one recipient"),
});
export type NotificationInput = z.infer<typeof notificationSchema>;

// One bell entry (GET /notifications).
export interface NotificationLogRow {
	id: string;
	subject: string;
	message: string | null;
	documentType: string;
	documentName: string;
	// The desk route of the record.
	path: string;
	read: boolean;
	createdAt: string;
}

// Fills `{{ doc.field }}`, `{{ doc.custom.field }}` and `{{ doctype }}` from the context. A missing value, or one that
// is not text, a number or a yes/no, is left empty. `escape` makes each value safe in HTML.
export function renderTemplate(
	template: string,
	context: Record<string, unknown>,
	escape?: (value: string) => string,
): string {
	return template.replace(/\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/g, (_match, path: string) => {
		let value: unknown = context;
		for (const key of path.split(".")) {
			value = value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
		}
		const text =
			typeof value === "string" || typeof value === "number" || typeof value === "boolean"
				? String(value)
				: value && typeof value === "object" && "toFixed" in value
					? String(value)
					: "";
		return escape ? escape(text) : text;
	});
}
