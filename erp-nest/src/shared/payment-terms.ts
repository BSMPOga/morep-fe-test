import Decimal from "decimal.js";
import { z } from "zod";

// Payment terms: when each part of an invoice (or order, or quotation) falls due. Restated from ERPNext's
// payment_schedule.py. Pure, so the forms and the API compute the same schedule.

const id = z.uuid();
const link = id
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const optionalDate = z.iso
	.date()
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const optionalDecimal = z
	.string()
	.regex(/^\d+(\.\d{1,4})?$/, "Enter a number with up to 4 decimal places")
	.nullish()
	.or(z.literal(""))
	.transform((value) => value || null);
const count = z.preprocess(
	(value) => (value === "" || value == null ? 0 : typeof value === "string" ? Number(value) : value),
	z.number().int().min(0),
);

export const DUE_DATE_BASES = [
	"Day(s) after invoice date",
	"Day(s) after the end of the invoice month",
	"Month(s) after the end of the invoice month",
] as const;
export type DueDateBasis = (typeof DUE_DATE_BASES)[number];
export const DISCOUNT_TYPES = ["Percentage", "Amount"] as const;

// A term's rule: what share of the total, due when, and an early payment discount until when.
export const termRule = {
	invoicePortion: optionalDecimal,
	dueDateBasedOn: z.enum(DUE_DATE_BASES).default("Day(s) after invoice date"),
	creditDays: count,
	creditMonths: count,
	discountType: z.enum(DISCOUNT_TYPES).default("Percentage"),
	discount: optionalDecimal,
	discountValidityBasedOn: z.enum(DUE_DATE_BASES).default("Day(s) after invoice date"),
	discountValidity: count,
};

export const paymentTermSchema = z.object({
	paymentTermName: z.string().trim().min(1).max(140),
	description: z
		.string()
		.trim()
		.max(1000)
		.nullish()
		.transform((value) => value || null),
	...termRule,
});

export const paymentTermsTemplateSchema = z.object({
	templateName: z.string().trim().min(1).max(140),
	// Payments made from an invoice are split over its terms, oldest due first.
	allocatePaymentBasedOnPaymentTerms: z.boolean().default(false),
	terms: z
		.array(
			z.object({
				paymentTermId: link,
				description: z
					.string()
					.trim()
					.max(1000)
					.nullish()
					.transform((value) => value || null),
				...termRule,
			}),
		)
		.min(1, "Add at least one term"),
});

// A document's schedule row as typed: a due date and a share (portion) or an amount.
export const paymentScheduleRowSchema = z.object({
	paymentTermId: link,
	description: z
		.string()
		.trim()
		.max(1000)
		.nullish()
		.transform((value) => value || null),
	dueDate: optionalDate,
	invoicePortion: optionalDecimal,
	paymentAmount: optionalDecimal,
	discountType: z.enum(DISCOUNT_TYPES).default("Percentage"),
	discount: optionalDecimal,
	discountDate: optionalDate,
});

// What a quotation, order or invoice adds to its body: a template (blank: the party's) or a schedule typed by hand.
export const paymentTermsFields = {
	paymentTermsTemplateId: link,
	paymentSchedule: z.array(paymentScheduleRowSchema).default([]),
};

const iso = (date: Date) => date.toISOString().slice(0, 10);
const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const addDays = (date: string, days: number) => {
	const out = parse(date);
	out.setUTCDate(out.getUTCDate() + days);
	return iso(out);
};
// The last day of the month `months` after the date's month.
const monthEnd = (date: string, months = 0) => {
	const out = parse(date);
	return iso(new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + months + 1, 0)));
};

// A date counted from the document's date by a basis (ERPNext's get_due_date and get_discount_date).
export function dateAfter(basis: DueDateBasis, date: string, days: number, months: number): string {
	if (basis === "Day(s) after the end of the invoice month") return addDays(monthEnd(date), days);
	if (basis === "Month(s) after the end of the invoice month") return monthEnd(date, months);
	return addDays(date, days);
}

export interface TermRule {
	paymentTermId?: string | null;
	description?: string | null;
	invoicePortion?: string | null;
	dueDateBasedOn: DueDateBasis;
	creditDays: number;
	creditMonths: number;
	discountType?: string;
	discount?: string | null;
	discountValidityBasedOn?: DueDateBasis;
	discountValidity?: number;
}

export interface PaymentScheduleRow {
	paymentTermId: string | null;
	description: string | null;
	dueDate: string;
	invoicePortion: Decimal;
	paymentAmount: Decimal;
	basePaymentAmount: Decimal;
	discountType: string;
	discount: Decimal;
	discountDate: string | null;
}

// Splits a total by portions; the last row takes what rounding leaves, so the rows add up exactly.
export function splitByPortion(total: Decimal, portions: Decimal[]): Decimal[] {
	let left = total;
	return portions.map((portion, index) => {
		if (index === portions.length - 1) return left;
		const share = total.mul(portion).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
		left = left.minus(share);
		return share;
	});
}

// A template's terms as a document's schedule: due dates from the document's date (never before it), amounts by
// portion of the grand total (and in company currency).
export function scheduleFromTerms(
	terms: TermRule[],
	date: string,
	grandTotal: Decimal,
	baseGrandTotal: Decimal,
): PaymentScheduleRow[] {
	const portions = terms.map((term) => new Decimal(term.invoicePortion ?? 0));
	const amounts = splitByPortion(grandTotal, portions);
	const baseAmounts = splitByPortion(baseGrandTotal, portions);
	return terms.map((term, n) => {
		const due = dateAfter(term.dueDateBasedOn, date, term.creditDays, term.creditMonths);
		const discount = new Decimal(term.discount ?? 0);
		return {
			paymentTermId: term.paymentTermId ?? null,
			description: term.description ?? null,
			dueDate: due < date ? date : due,
			invoicePortion: portions[n],
			paymentAmount: amounts[n],
			basePaymentAmount: baseAmounts[n],
			discountType: term.discountType ?? "Percentage",
			discount,
			discountDate: discount.gt(0)
				? dateAfter(
						term.discountValidityBasedOn ?? "Day(s) after invoice date",
						date,
						term.discountValidity ?? 0,
						term.discountValidity ?? 0,
					)
				: null,
		};
	});
}

export interface SettledRow {
	paymentTermId: string | null;
	dueDate: string;
	basePaymentAmount: Decimal;
	paidAmount: Decimal;
	outstanding: Decimal;
}

// What is paid on each row of a schedule (company currency): payments that name a term go to that term first; the
// rest of what has been paid settles the rows oldest due first.
export function settleSchedule(
	rows: { paymentTermId: string | null; dueDate: string; basePaymentAmount: Decimal }[],
	paidOnTerm: Map<string, Decimal>,
	totalPaid: Decimal,
): SettledRow[] {
	const settled = rows.map((row) => ({
		...row,
		paidAmount: new Decimal(0),
		outstanding: row.basePaymentAmount,
	}));
	const order = settled
		.map((_, n) => n)
		.sort((a, b) => settled[a].dueDate.localeCompare(settled[b].dueDate) || a - b);
	let free = totalPaid;
	const pay = (row: SettledRow, amount: Decimal) => {
		const take = Decimal.max(Decimal.min(amount, row.outstanding), 0);
		row.paidAmount = row.paidAmount.plus(take);
		row.outstanding = row.outstanding.minus(take);
		free = free.minus(take);
		return take;
	};
	for (const [termId, amount] of paidOnTerm) {
		let left = amount;
		for (const n of order) {
			if (settled[n].paymentTermId !== termId || !left.gt(0)) continue;
			left = left.minus(pay(settled[n], Decimal.min(left, free)));
		}
	}
	for (const n of order) if (free.gt(0)) pay(settled[n], free);
	return settled;
}
