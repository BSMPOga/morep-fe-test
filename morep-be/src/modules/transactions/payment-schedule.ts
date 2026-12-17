import {
	scheduleFromTerms,
	settleSchedule,
	splitByPortion,
	type DueDateBasis,
	type PaymentScheduleRow,
} from "../../shared";
import Decimal from "decimal.js";
import { EntityManager } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { roundMoney } from "../../core/money";
import { PurchaseInvoice, PurchaseInvoicePaymentSchedule } from "../buying/entities/buying.entity";
import { SalesInvoice, SalesInvoicePaymentSchedule } from "../selling/entities/selling.entity";
import {
	PaymentTerm,
	PaymentTermsTemplate,
	PaymentTermsTemplateDetail,
} from "../setup/entities/masters.entity";
import { basePayableTotal, dec, Row, ZERO } from "./document-tables";

const invalid = (message: string) => new BusinessRuleException(message);

export interface ScheduleInput {
	companyId: string;
	// The template the document names, and its party's (taken when the document names none and has no schedule
	// of its own).
	templateId: string | null;
	partyTemplateId: string | null;
	// Rows typed by hand (two or more make a custom schedule).
	typed: Row[];
	// The document's date and, for an invoice, the due date typed on it.
	date: string;
	dueDate: string | null;
	isInvoice: boolean;
	// What the party owes, in the document's and the company's currency.
	grandTotal: Decimal;
	baseGrandTotal: Decimal;
}

// A quotation's, order's or invoice's payment schedule (ERPNext's set_payment_schedule and its checks): from its
// template, else as typed, else one row for the whole amount on the due date. Returns the rows to store, the
// template, and the due date (the last row's).
export async function paymentSchedule(m: EntityManager, input: ScheduleInput) {
	const templateId = input.templateId ?? (input.typed.length > 1 ? null : input.partyTemplateId);
	let rows: PaymentScheduleRow[];
	if (templateId) {
		const template = await m.findOneBy(PaymentTermsTemplate, { companyId: input.companyId, id: templateId });
		if (!template) throw invalid("Payment Terms Template does not exist");
		const terms = await m.find(PaymentTermsTemplateDetail, {
			where: { parentId: template.id },
			order: { idx: "ASC" },
		});
		rows = scheduleFromTerms(
			terms.map((term) => ({
				...term,
				invoicePortion: term.invoicePortion?.toString() ?? "0",
				discount: term.discount?.toString() ?? null,
				dueDateBasedOn: term.dueDateBasedOn as DueDateBasis,
				discountValidityBasedOn: term.discountValidityBasedOn as DueDateBasis,
			})),
			input.date,
			input.grandTotal,
			input.baseGrandTotal,
		);
	} else if (input.typed.length > 1) {
		rows = typedRows(input);
	} else {
		rows = [
			{
				paymentTermId: input.typed[0]?.paymentTermId ?? null,
				description: input.typed[0]?.description ?? null,
				dueDate: input.dueDate ?? input.typed[0]?.dueDate ?? input.date,
				invoicePortion: new Decimal(100),
				paymentAmount: input.grandTotal,
				basePaymentAmount: input.baseGrandTotal,
				discountType: "Percentage",
				discount: ZERO,
				discountDate: null,
			},
		];
	}
	const seen = new Set<string>();
	for (const [index, row] of rows.entries()) {
		if (row.dueDate < input.date) {
			throw invalid(
				input.isInvoice
					? "Due Date cannot be before Posting Date"
					: `Row ${index + 1}: Due Date in the Payment Terms table cannot be before Posting Date`,
			);
		}
		if (seen.has(row.dueDate)) {
			throw invalid(
				`Rows with duplicate due dates in other rows were found: ${row.dueDate} in row ${index + 1}`,
			);
		}
		seen.add(row.dueDate);
		if (row.discountDate && row.discountDate > row.dueDate) {
			throw invalid(`Row ${index + 1}: Discount Date cannot be after the Due Date`);
		}
	}
	return {
		templateId,
		rows,
		dueDate: rows.reduce((last, row) => (row.dueDate > last ? row.dueDate : last), input.date),
	};
}

// A schedule typed by hand: each row a due date and a portion (or, without portions, an amount); the rows add up
// to the total.
function typedRows(input: ScheduleInput): PaymentScheduleRow[] {
	const byPortion = input.typed.every((row) => row.invoicePortion != null);
	input.typed.forEach((row, index) => {
		if (!row.dueDate) throw invalid(`Row ${index + 1}: Due Date is required in the Payment Schedule`);
		if (!byPortion && row.paymentAmount == null) {
			throw invalid(`Row ${index + 1}: enter an Invoice Portion or a Payment Amount`);
		}
	});
	const rate = input.grandTotal.isZero() ? new Decimal(1) : input.baseGrandTotal.div(input.grandTotal);
	let amounts: Decimal[];
	let bases: Decimal[];
	if (byPortion) {
		const portions = input.typed.map((row) => dec(row.invoicePortion));
		amounts = splitByPortion(input.grandTotal, portions);
		bases = splitByPortion(input.baseGrandTotal, portions);
	} else {
		amounts = input.typed.map((row) => dec(row.paymentAmount));
		bases = amounts.map((amount, n) =>
			n === amounts.length - 1
				? input.baseGrandTotal.minus(
						amounts.slice(0, -1).reduce((sum, a) => sum.plus(roundMoney(a.mul(rate))), ZERO),
					)
				: roundMoney(amount.mul(rate)),
		);
	}
	const total = amounts.reduce((sum, amount) => sum.plus(amount), ZERO);
	if (!total.eq(input.grandTotal)) {
		throw invalid("Total Payment Amount in Payment Schedule must be equal to Grand / Rounded Total");
	}
	return input.typed.map((row, n) => ({
		paymentTermId: row.paymentTermId ?? null,
		description: row.description ?? null,
		dueDate: row.dueDate,
		invoicePortion: byPortion
			? dec(row.invoicePortion)
			: input.grandTotal.isZero()
				? ZERO
				: amounts[n].div(input.grandTotal).mul(100).toDecimalPlaces(4),
		paymentAmount: amounts[n],
		basePaymentAmount: bases[n],
		discountType: row.discountType ?? "Percentage",
		discount: dec(row.discount),
		discountDate: row.discountDate ?? null,
	}));
}

// An invoice's schedule with what is paid on each row (company currency): payments naming a term go to it, the rest
// of what the party ledger says is paid settles the rows oldest due first. Empty for a document without one.
export async function settledSchedule(m: EntityManager, doctype: string, id: string) {
	const isSale = doctype === "Sales Invoice";
	if (!isSale && doctype !== "Purchase Invoice") return [];
	const header = isSale
		? await m.findOneBy(SalesInvoice, { id })
		: await m.findOneBy(PurchaseInvoice, { id });
	if (!header) return [];
	const rows: Row[] = isSale
		? await m.find(SalesInvoicePaymentSchedule, { where: { parentId: id }, order: { idx: "ASC" } })
		: await m.find(PurchaseInvoicePaymentSchedule, { where: { parentId: id }, order: { idx: "ASC" } });
	if (!rows.length) return [];
	const named: Row[] = await m.query(
		`SELECT r."paymentTermId", SUM(r."allocatedAmount")::text AS amount
		 FROM payment_entry_references r JOIN documents d ON d.id = r."parentId"
		 WHERE r."referenceId" = $1 AND d.docstatus = 1 AND r."paymentTermId" IS NOT NULL GROUP BY r."paymentTermId"`,
		[id],
	);
	const paid = basePayableTotal(header).minus(header.outstandingAmount);
	const settled = settleSchedule(
		rows.map((row) => ({
			paymentTermId: row.paymentTermId,
			dueDate: row.dueDate,
			basePaymentAmount: row.basePaymentAmount,
		})),
		new Map(named.map((row) => [row.paymentTermId as string, new Decimal(row.amount)])),
		Decimal.max(paid, 0),
	);
	return rows.map((row, n): Row => ({
		...row,
		paidAmount: settled[n].paidAmount,
		outstanding: settled[n].outstanding,
	}));
}

// A payment's references that name a payment term: the term is on the invoice's schedule, and what is allocated to
// it (over every row naming it) is not more than it has outstanding.
export async function checkTermAllocations(m: EntityManager, references: Row[]) {
	const totals = new Map<string, { row: Row; index: number; amount: Decimal }>();
	references.forEach((row, index) => {
		if (!row.paymentTermId) return;
		const key = `${row.referenceId}|${row.paymentTermId}`;
		const seen = totals.get(key);
		if (seen) seen.amount = seen.amount.plus(dec(row.allocatedAmount));
		else totals.set(key, { row, index, amount: dec(row.allocatedAmount) });
	});
	for (const { row, index, amount } of totals.values()) {
		const label = `Row #${index + 1}`;
		const schedule = await settledSchedule(m, row.referenceType, row.referenceId);
		const terms = schedule.filter((entry) => entry.paymentTermId === row.paymentTermId);
		const term = await m.findOneBy(PaymentTerm, { id: row.paymentTermId });
		if (!terms.length)
			throw invalid(`${label}: Payment Term ${term?.name ?? ""} is not on that invoice's schedule`);
		const left = terms.reduce((sum, entry) => sum.plus(entry.outstanding), ZERO);
		if (amount.gt(left)) {
			throw invalid(
				`${label}: Allocated amount ${amount.toFixed(2)} cannot be greater than outstanding amount ${left.toFixed(2)} for payment term ${term?.name ?? ""}`,
			);
		}
	}
}
