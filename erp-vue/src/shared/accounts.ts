import Decimal from "decimal.js";
import { z } from "zod";

// Journal Entry, Payment Entry, Payment Reconciliation and Period Closing Voucher bodies, as drafts are saved, and
// the reconciliation's oldest-first allocation. Totals and outstanding amounts are worked out by the API.

const id = z.uuid();
const link = id
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const amount = z.string().regex(/^\d+(\.\d{1,4})?$/, "Enter an amount with up to 4 decimal places");
// A row's other side, left blank, is zero.
const zeroIfBlank = amount
	.or(z.literal(""))
	.nullish()
	.transform((value) => value || "0");
// A deduction may be negative (it then credits its account).
const signedAmount = z.string().regex(/^-?\d+(\.\d{1,4})?$/, "Enter an amount with up to 4 decimal places");
const text = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.nullish()
		.transform((value) => value || null);
const optionalDate = z.iso
	.date()
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);

export const ACCOUNTS_DOCTYPES = [
	"Journal Entry",
	"Payment Entry",
	"Payment Reconciliation",
	"Period Closing Voucher",
] as const;
export type AccountsDoctype = (typeof ACCOUNTS_DOCTYPES)[number];

export const JOURNAL_VOUCHER_TYPES = [
	"Journal Entry",
	"Bank Entry",
	"Cash Entry",
	"Credit Card Entry",
	"Debit Note",
	"Credit Note",
	"Contra Entry",
	"Write Off Entry",
	"Opening Entry",
	"Depreciation Entry",
] as const;
export const PARTY_TYPES = ["Customer", "Supplier"] as const;
export type PartyType = (typeof PARTY_TYPES)[number];
// What a journal row or a payment may be allocated against.
export const REFERENCE_TYPES = ["Sales Invoice", "Purchase Invoice", "Journal Entry"] as const;
// What pays in a reconciliation: an unallocated payment or journal, or a credit or debit note.
export const PAYMENT_SIDE_TYPES = [
	"Payment Entry",
	"Journal Entry",
	"Sales Invoice",
	"Purchase Invoice",
] as const;
export const PAYMENT_TYPES = ["Receive", "Pay", "Internal Transfer"] as const;
export const PERIODICITIES = ["Monthly", "Quarterly", "Half-Yearly", "Yearly"] as const;
export type Periodicity = (typeof PERIODICITIES)[number];

export const journalEntrySchema = z.object({
	postingDate: z.iso.date(),
	// Kept for older clients: a journal is always in the company currency.
	currency: z.string().length(3).nullish(),
	// Depreciation Entries are made by assets; one typed in by hand cannot be submitted.
	voucherType: z.enum(JOURNAL_VOUCHER_TYPES).default("Journal Entry"),
	chequeNo: text(140),
	chequeDate: optionalDate,
	userRemark: text(2000),
	lines: z
		.array(
			z.object({
				accountId: id,
				// Needed for income and expense accounts. Left empty, the company's default cost center is used.
				costCenterId: link,
				partyType: z
					.enum(PARTY_TYPES)
					.nullish()
					.or(z.literal(""))
					.transform((value) => value || null),
				partyId: link,
				debit: zeroIfBlank,
				credit: zeroIfBlank,
				referenceType: z
					.enum(REFERENCE_TYPES)
					.nullish()
					.or(z.literal(""))
					.transform((value) => value || null),
				referenceId: link,
				projectId: link,
			}),
		)
		.min(2, "Add at least two rows"),
});

export const paymentEntrySchema = z.object({
	paymentType: z.enum(PAYMENT_TYPES),
	postingDate: z.iso.date(),
	partyType: z
		.enum(PARTY_TYPES)
		.nullish()
		.or(z.literal(""))
		.transform((value) => value || null),
	partyId: link,
	// Blank: the party account (Receive) or the company's bank or cash account.
	paidFromId: link,
	paidToId: link,
	paidAmount: amount,
	referenceNo: text(140),
	referenceDate: optionalDate,
	remarks: text(2000),
	references: z
		.array(
			z.object({
				referenceType: z.enum(REFERENCE_TYPES),
				referenceId: id,
				allocatedAmount: amount,
				// The invoice's payment term this pays (blank: its terms oldest due first).
				paymentTermId: link,
			}),
		)
		.default([]),
	deductions: z.array(z.object({ accountId: id, costCenterId: link, amount: signedAmount })).default([]),
});

export const paymentReconciliationSchema = z.object({
	partyType: z.enum(PARTY_TYPES),
	partyId: id,
	// Blank: the party's receivable or payable account.
	accountId: link,
	postingDate: z.iso.date(),
	allocations: z
		.array(
			z.object({
				referenceType: z.enum(PAYMENT_SIDE_TYPES),
				referenceId: id,
				invoiceType: z.enum(REFERENCE_TYPES),
				invoiceId: id,
				allocatedAmount: amount,
			}),
		)
		// Empty on a draft until Get Unreconciled Entries fills it; submitting needs at least one.
		.default([]),
});

export const periodClosingVoucherSchema = z.object({
	fiscalYearId: id,
	// Blank: the fiscal year's end.
	periodEndDate: optionalDate,
	closingAccountHeadId: id,
	remarks: text(2000),
});

export const accountsSchemas = {
	"Journal Entry": journalEntrySchema,
	"Payment Entry": paymentEntrySchema,
	"Payment Reconciliation": paymentReconciliationSchema,
	"Period Closing Voucher": periodClosingVoucherSchema,
} as const;

export type JournalEntryPayload = z.infer<typeof journalEntrySchema>;

// New drafts made from a submitted document: target <- source.
export const ACCOUNTS_MAPPINGS = [
	{ target: "Payment Entry", source: "Sales Invoice" },
	{ target: "Payment Entry", source: "Purchase Invoice" },
] as const;

// A voucher with an outstanding amount, as GET /accounts/outstanding lists it. Positive: owed on it (an invoice);
// negative: paid ahead or credited (an unallocated payment, a credit note).
export interface OutstandingVoucher {
	voucherType: string;
	voucherId: string;
	voucherNo: string;
	postingDate: string;
	dueDate: string | null;
	outstanding: string;
}

export interface Allocation {
	referenceType: string;
	referenceId: string;
	invoiceType: string;
	invoiceId: string;
	allocatedAmount: string;
}

// ERPNext's reconciliation allocate: each payment-side voucher (negative outstanding), oldest first, pays the oldest
// invoices still open, as far as it goes.
export function allocate(vouchers: OutstandingVoucher[]): Allocation[] {
	const byDate = (a: OutstandingVoucher, b: OutstandingVoucher) =>
		a.postingDate.localeCompare(b.postingDate) || a.voucherNo.localeCompare(b.voucherNo);
	const payments = vouchers
		.filter((row) => new Decimal(row.outstanding).lt(0))
		.sort(byDate)
		.map((row) => ({ row, left: new Decimal(row.outstanding).neg() }));
	const invoices = vouchers
		.filter((row) => new Decimal(row.outstanding).gt(0) && row.voucherType !== "Payment Entry")
		.sort(byDate)
		.map((row) => ({ row, left: new Decimal(row.outstanding) }));
	const out: Allocation[] = [];
	for (const payment of payments) {
		for (const invoice of invoices) {
			if (payment.left.isZero()) break;
			if (invoice.left.isZero()) continue;
			const share = Decimal.min(payment.left, invoice.left);
			payment.left = payment.left.minus(share);
			invoice.left = invoice.left.minus(share);
			out.push({
				referenceType: payment.row.voucherType,
				referenceId: payment.row.voucherId,
				invoiceType: invoice.row.voucherType,
				invoiceId: invoice.row.voucherId,
				allocatedAmount: share.toString(),
			});
		}
	}
	return out;
}
