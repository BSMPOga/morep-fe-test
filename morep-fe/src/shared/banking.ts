import { z } from "zod";

// Banks, bank accounts, bank transactions (a statement's lines) and their reconciliation with the payment and journal
// entries that moved money through the account. Restated from ERPNext's bank, bank_account, bank_transaction,
// bank_reconciliation_tool and bank_clearance.

const id = z.uuid();
const text = (max = 500) =>
	z
		.string()
		.trim()
		.max(max)
		.nullish()
		.transform((value) => value || null);
const amount = z
	.string()
	.regex(/^\d+(\.\d{1,2})?$/, "Enter an amount with up to 2 decimal places")
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || "0");

export const bankSchema = z.object({ bankName: z.string().trim().min(1).max(140), swiftNumber: text(140) });

export const bankAccountSchema = z.object({
	accountName: z.string().trim().min(1).max(140),
	bankId: id,
	// The company's ledger account of type Bank this account posts to.
	accountId: id,
	bankAccountNo: text(140),
	iban: text(64),
	isDefault: z.boolean().default(false),
	disabled: z.boolean().default(false),
});

// The vouchers a bank transaction can be matched with.
export const BANK_VOUCHER_TYPES = ["Payment Entry", "Journal Entry"] as const;
export type BankVoucherType = (typeof BANK_VOUCHER_TYPES)[number];

export const bankTransactionSchema = z.object({
	date: z.iso.date(),
	bankAccountId: id,
	// One of the two is above zero.
	deposit: amount,
	withdrawal: amount,
	description: text(2000),
	referenceNumber: text(140),
	transactionId: text(140),
	// Matches made before submitting; more are added (and removed) by the reconcile actions.
	payments: z
		.array(z.object({ paymentDocument: z.enum(BANK_VOUCHER_TYPES), paymentEntryId: id }))
		.default([]),
});

// The reconcile action: vouchers to match, each taking what is left of it or of the transaction.
export const reconcileSchema = z.object({
	vouchers: z
		.array(z.object({ paymentDocument: z.enum(BANK_VOUCHER_TYPES), paymentEntryId: id }))
		.min(1, "Choose at least one voucher"),
});

export const unreconcileSchema = z.object({ paymentEntryId: id });

// A statement imported as CSV: Date, Description, Deposit, Withdrawal, Reference Number, Transaction ID columns
// (headers matched without case; Date as YYYY-MM-DD).
export const bankStatementImportSchema = z.object({
	bankAccountId: id,
	csv: z.string().min(1, "Paste or upload the statement").max(2_000_000),
});

// Bank Clearance: clearance dates set by hand (blank clears it).
export const bankClearanceSchema = z.object({
	entries: z
		.array(
			z.object({
				paymentDocument: z.enum(BANK_VOUCHER_TYPES),
				paymentEntryId: id,
				clearanceDate: z.iso
					.date()
					.nullish()
					.or(z.literal(""))
					.transform((value) => value || null),
			}),
		)
		.min(1),
});

// Reads a CSV statement: quoted fields, commas inside quotes, CRLF lines. Returns rows keyed by lower-case header.
export function parseCsv(text: string): Record<string, string>[] {
	const lines: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"' && text[i + 1] === '"') {
				field += '"';
				i++;
			} else if (c === '"') quoted = false;
			else field += c;
		} else if (c === '"') quoted = true;
		else if (c === ",") {
			row.push(field);
			field = "";
		} else if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			row.push(field);
			if (row.some((value) => value.trim())) lines.push(row);
			row = [];
			field = "";
		} else field += c;
	}
	row.push(field);
	if (row.some((value) => value.trim())) lines.push(row);
	const [header = [], ...body] = lines;
	const keys = header.map((name) => name.trim().toLowerCase());
	return body.map((values) => Object.fromEntries(keys.map((key, n) => [key, (values[n] ?? "").trim()])));
}

export const BANKING_DOCTYPES = ["Bank Transaction"] as const;
export const bankingSchemas = { "Bank Transaction": bankTransactionSchema } as const;

// New drafts made from a submitted bank transaction: a payment or a journal entry for it.
export const BANKING_MAPPINGS = [
	{ target: "Payment Entry", source: "Bank Transaction" },
	{ target: "Journal Entry", source: "Bank Transaction" },
] as const;
