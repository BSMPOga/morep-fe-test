import { randomUUID } from "node:crypto";
import { UserRole } from "./entities/user-role.entity";
import { In, IsNull, Not } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { documentPayloadSchemas, MASTER_DOCTYPES, type MasterDoctype } from "../../shared";
import { MASTER_RULES, type MasterRule } from "../setup/master-rules";
import { displayName, User } from "../users/entities/user.entity";
import { UserPermission } from "./entities/user-permission.entity";

const invalid = (message: string) => new BusinessRuleException(message);
const isMaster = (doctype: string): doctype is MasterDoctype => doctype in MASTER_DOCTYPES;

// Frappe's User Permission checks (docs/modules/user-permissions.md): a real record of a master doctype, a doctype
// to apply to, no duplicates, one default per user and doctype.
export const userPermissionRules: Record<"User Permission", MasterRule> = {
	"User Permission": {
		entity: UserPermission,
		name: (_input, existing) => existing?.name ?? randomUUID(),
		async validate({ m, company, existing }, input) {
			const companyId = company.id;
			const user = await m.findOneBy(User, { id: input.userId });
			if (!user || !(await m.existsBy(UserRole, { companyId, userId: input.userId })))
				throw invalid("User does not exist");
			if (!isMaster(input.allow)) throw invalid(`${input.allow} is not a doctype user permissions can allow`);
			if (!(await m.existsBy(MASTER_RULES[input.allow].entity, { companyId, id: input.forValue }))) {
				throw invalid(`${input.allow} does not exist`);
			}
			if (
				input.applicableFor &&
				!isMaster(input.applicableFor) &&
				!(input.applicableFor in documentPayloadSchemas)
			) {
				throw invalid(`Applicable For: ${input.applicableFor} is not a doctype`);
			}
			const others = existing ? { id: Not(existing.id) } : {};
			const same = { companyId, userId: input.userId, allow: input.allow, ...others };
			const duplicate = await m.existsBy(UserPermission, {
				...same,
				forValue: input.forValue,
				applicableFor: input.applicableFor ?? IsNull(),
			});
			if (duplicate) throw invalid("User permission already exists");
			if (!input.isDefault) return;
			// Frappe: another default for the same applicable-for, or one that applies to every doctype.
			const overlap = await m.exists(UserPermission, {
				where: [
					{ ...same, isDefault: true, applicableFor: input.applicableFor ?? IsNull() },
					{ ...same, isDefault: true, applicableFor: IsNull() },
				],
			});
			if (overlap)
				throw invalid(`${displayName(user)} has already assigned default value for ${input.allow}.`);
		},
		// The list and form show the user's and the record's names beside their ids.
		async computed(m, rows) {
			const users = await m.findBy(User, { id: In([...new Set(rows.map((row) => row.userId))]) });
			const userNames = new Map(users.map((user) => [user.id, displayName(user)]));
			for (const row of rows) {
				row.user = userNames.get(row.userId) ?? null;
				const rule = isMaster(row.allow) ? MASTER_RULES[row.allow] : undefined;
				row.value = rule ? ((await m.findOneBy(rule.entity, { id: row.forValue }))?.name ?? null) : null;
			}
		},
	},
};
