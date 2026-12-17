import { z } from "zod";
import { BusinessRuleException } from "../../common/errors";
import { documentPayloadSchemas, MASTER_DOCTYPES } from "../../shared";
import { CustomDocType } from "../customization/entities/customization.entity";
import { Role } from "../roles/entities/role.entity";
import type { MasterRule } from "../setup/master-rules";
import { Notification, NotificationRecipient } from "./entities/notification.entity";

// Bodies differ per doctype.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const invalid = (message: string) => new BusinessRuleException(message);
const FIELD = /^[A-Za-z][\w.]*$/;

// Frappe's Notification checks (docs/modules/notifications.md): a doctype with the event, the fields the event
// needs, and recipients that name someone.
export const notificationRules: Record<"Notification", MasterRule> = {
	Notification: {
		entity: Notification,
		name: (input) => input.notificationName,
		nameField: "notificationName",
		children: { recipients: { entity: NotificationRecipient } },
		async validate({ m, company }, input) {
			const doctype = input.documentType as string;
			const custom = await m.findOneBy(CustomDocType, {
				companyId: company.id,
				name: doctype,
				isChildTable: false,
			});
			const isDocument = doctype in documentPayloadSchemas;
			if (!(doctype in MASTER_DOCTYPES) && !isDocument && !custom) {
				throw invalid(`${doctype} is not a doctype notifications can watch`);
			}
			const submittable = isDocument || Boolean(custom?.isSubmittable);
			if ((input.event === "Submit" || input.event === "Cancel") && !submittable) {
				throw invalid(`${doctype} is not submittable, so it has no ${input.event} event`);
			}
			const days = input.event === "Days Before" || input.event === "Days After";
			if (days && !input.dateField) throw invalid(`${input.event} needs a date field`);
			if (!days) {
				input.dateField = null;
				input.days = 0;
			}
			if (input.event === "Value Change" && !input.valueChanged) {
				throw invalid("Value Change needs the field to watch");
			}
			if (input.event !== "Value Change") input.valueChanged = null;
			for (const field of [input.dateField, input.valueChanged, input.conditionField]) {
				if (field && !FIELD.test(field)) throw invalid(`${field} is not a field name`);
			}
			for (const [index, row] of (input.recipients as Row[]).entries()) {
				const where = `Recipients row ${index + 1}`;
				if (!row.receiverByField && !row.receiverByRoleId && !row.email) {
					throw invalid(`${where}: choose a document field, a role or an email address`);
				}
				if (row.receiverByField && !FIELD.test(row.receiverByField)) {
					throw invalid(`${where}: ${row.receiverByField} is not a field name`);
				}
				if (row.email && !z.email().safeParse(row.email).success) {
					throw invalid(`${where}: ${row.email} is not an email address`);
				}
				if (
					row.receiverByRoleId &&
					!(await m.existsBy(Role, { companyId: company.id, id: row.receiverByRoleId }))
				) {
					throw invalid(`${where}: Role does not exist`);
				}
			}
		},
	},
};
