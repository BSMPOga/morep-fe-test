import { BusinessRuleException } from "../../common/errors";
import type { MasterRule } from "../setup/master-rules";
import { Account, Bank, BankAccount } from "../setup/entities/masters.entity";

// Banks and the company's bank accounts (ERPNext's bank.py and bank_account.py).

const invalid = (message: string) => new BusinessRuleException(message);

export const bankingRules: Record<"Bank" | "Bank Account", MasterRule> = {
	Bank: {
		entity: Bank,
		name: (input) => input.bankName,
		nameField: "bankName",
	},

	"Bank Account": {
		entity: BankAccount,
		// ERPNext names it "<account name> - <bank>"; the name here is the account name, unique in the company.
		name: (input) => input.accountName,
		nameField: "accountName",
		links: { bankId: "Bank", accountId: "Account" },
		async validate({ m, company, existing }, input) {
			const account = await m.findOneByOrFail(Account, { companyId: company.id, id: input.accountId });
			if (account.isGroup || account.disabled || account.accountType !== "Bank") {
				throw invalid(`Account ${account.name} must be an enabled ledger account of type Bank`);
			}
			if (account.currency !== company.currency) {
				throw invalid(
					`Account ${account.name} is in ${account.currency}; bank accounts are in the company currency`,
				);
			}
			const [taken] = await m.query(
				`SELECT name FROM bank_accounts WHERE "companyId" = $1 AND "accountId" = $2 AND id IS DISTINCT FROM $3 LIMIT 1`,
				[company.id, account.id, existing?.id ?? null],
			);
			if (taken) throw invalid(`Account ${account.name} is already used by Bank Account ${taken.name}`);
		},
		// One default bank account per company.
		async afterSave({ m, company }, row) {
			if (row.isDefault) {
				await m.query(
					`UPDATE bank_accounts SET "isDefault" = false WHERE "companyId" = $1 AND id <> $2 AND "isDefault"`,
					[company.id, row.id],
				);
			}
		},
	},
};
