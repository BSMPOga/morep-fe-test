import { computeTotals, type Totals, type TotalsTax } from "../../shared";
import Decimal from "decimal.js";
import { randomUUID } from "node:crypto";
import { EntityManager, EntityTarget } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Document } from "../platform/entities/document.entity";

// Storage shared by the buying and selling documents: a typed header with the document's id, child tables of rows,
// and the totals the shared engine computes.

// Bodies and rows differ per doctype; the zod schemas and entities type them at the edges.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface DoctypeTables {
	header: EntityTarget<Row>;
	children: Record<string, EntityTarget<Row>>;
	series: string;
}

export const ZERO = new Decimal(0);
export const HUNDRED_PERCENT = new Decimal(100);
export const today = () => new Date().toISOString().slice(0, 10);
export const dec = (value: unknown) => new Decimal((value as Decimal.Value | null | undefined) ?? 0);

const BOOKKEEPING = ["companyId", "parentId", "idx"];
const strip = (row: Row, keys: string[]) => {
	const out: Row = { ...row };
	for (const key of keys) delete out[key];
	return out;
};

// The header and child rows of a document, as stored. Throws when it was never saved.
export async function documentRows(
	m: EntityManager,
	doctype: string,
	tables: DoctypeTables,
	id: string,
	lock = false,
) {
	const header = await m.findOne(tables.header, {
		where: { id },
		...(lock ? { lock: { mode: "pessimistic_write" as const } } : {}),
	});
	if (!header) throw new BusinessRuleException(`Save the ${doctype} first`);
	const children: Record<string, Row[]> = {};
	for (const [field, entity] of Object.entries(tables.children)) {
		children[field] = await m.find(entity, { where: { parentId: id }, order: { idx: "ASC" } });
	}
	return { header, children };
}

// The body as a form edits it: header fields and child rows (with their ids, which later documents link to).
export function bodyOf(header: Row, children: Record<string, Row[]>): Row {
	return {
		...strip(header, ["id", "companyId"]),
		...Object.fromEntries(
			Object.entries(children).map(([field, rows]) => [field, rows.map((row) => strip(row, BOOKKEEPING))]),
		),
	};
}

// Writes a draft: the header (over what was saved) and its child rows, replaced.
export async function writeDocument(
	m: EntityManager,
	tables: DoctypeTables,
	doc: Document,
	header: Row,
	children: Record<string, Row[]>,
) {
	const existing = await m.findOne(tables.header, { where: { id: doc.id } });
	await m.save(tables.header, { ...(existing ?? {}), ...header, id: doc.id, companyId: doc.companyId });
	for (const [field, entity] of Object.entries(tables.children)) {
		await m.delete(entity, { parentId: doc.id });
		const rows = (children[field] ?? []).map((row, index) => ({
			...row,
			id: randomUUID(),
			companyId: doc.companyId,
			parentId: doc.id,
			idx: index + 1,
		}));
		if (rows.length) await m.insert(entity, rows);
	}
}

// An amendment's rows: a copy of the cancelled document, with `reset` undoing what submitting it changed.
export async function copyDocument(
	m: EntityManager,
	doctype: string,
	tables: DoctypeTables,
	from: Document,
	to: Document,
	reset: { header?: Row; row?: (row: Row) => Row } = {},
) {
	const { header, children } = await documentRows(m, doctype, tables, from.id);
	await m.insert(tables.header, { ...header, ...reset.header, id: to.id });
	for (const [field, rows] of Object.entries(children)) {
		const copies = rows.map((row) => ({
			...row,
			...(reset.row?.(row) ?? {}),
			id: randomUUID(),
			parentId: to.id,
		}));
		if (copies.length) await m.insert(tables.children[field], copies);
	}
}

export const toTotalsTax = (tax: Row): TotalsTax => ({
	chargeType: tax.chargeType,
	accountHeadId: tax.accountHeadId,
	rate: tax.rate,
	taxAmount: tax.taxAmount,
	rowId: tax.rowId,
	includedInPrintRate: tax.includedInPrintRate,
	category: tax.category,
	addDeductTax: tax.addDeductTax,
});

// What a party is owed or owes: the rounded total when rounding applies, else the grand total.
export const payableTotal = (totals: Pick<Totals, "roundedTotal" | "roundingAdjustment" | "grandTotal">) =>
	!totals.roundingAdjustment.isZero() && !totals.roundedTotal.isZero()
		? totals.roundedTotal
		: totals.grandTotal;

// The same in company currency.
export const basePayableTotal = (
	header: Pick<Totals, "roundedTotal" | "roundingAdjustment" | "baseGrandTotal" | "baseRoundedTotal">,
) =>
	header.roundingAdjustment.isZero() || header.roundedTotal.isZero()
		? header.baseGrandTotal
		: header.baseRoundedTotal;

export const headerTotals = (totals: Totals) => ({
	totalQty: totals.totalQty,
	total: totals.total,
	baseTotal: totals.baseTotal,
	netTotal: totals.netTotal,
	baseNetTotal: totals.baseNetTotal,
	taxesAndChargesAdded: totals.taxesAndChargesAdded,
	baseTaxesAndChargesAdded: totals.baseTaxesAndChargesAdded,
	taxesAndChargesDeducted: totals.taxesAndChargesDeducted,
	baseTaxesAndChargesDeducted: totals.baseTaxesAndChargesDeducted,
	totalTaxesAndCharges: totals.totalTaxesAndCharges,
	baseTotalTaxesAndCharges: totals.baseTotalTaxesAndCharges,
	grandTotal: totals.grandTotal,
	baseGrandTotal: totals.baseGrandTotal,
	roundingAdjustment: totals.roundingAdjustment,
	baseRoundingAdjustment: totals.baseRoundingAdjustment,
	roundedTotal: totals.roundedTotal,
	baseRoundedTotal: totals.baseRoundedTotal,
});

// What to store for each item row once totals are known.
export const itemTotals = (totals: Totals, n: number) => {
	const t = totals.items[n];
	return {
		stockQty: t.stockQty,
		rate: t.rate,
		amount: t.amount,
		netRate: t.netRate,
		netAmount: t.netAmount,
		baseRate: t.baseRate,
		baseAmount: t.baseAmount,
		baseNetRate: t.baseNetRate,
		baseNetAmount: t.baseNetAmount,
		itemTaxAmount: t.itemTaxAmount,
		valuationRate: t.valuationRate,
	};
};

// The tax rows to store, with their computed amounts.
export const storedTaxes = (taxes: Row[], totals: Totals) =>
	taxes.map((tax, i) => ({
		chargeType: tax.chargeType,
		accountHeadId: tax.accountHeadId,
		rate: tax.chargeType === "Actual" || tax.rate == null ? null : dec(tax.rate),
		taxAmount: totals.taxes[i].taxAmount,
		total: totals.taxes[i].total,
		baseTaxAmount: totals.taxes[i].baseTaxAmount,
		baseTotal: totals.taxes[i].baseTotal,
		rowId: tax.rowId,
		includedInPrintRate: tax.includedInPrintRate,
		category: tax.category,
		addDeductTax: tax.addDeductTax,
		costCenterId: tax.costCenterId,
		description: tax.description,
	}));

// Taxes copied to a document made from another; a credit or debit note negates the Actual amounts.
export const mappedTaxes = (taxes: Row[], negate = false) =>
	taxes.map((tax) => ({
		chargeType: tax.chargeType,
		accountHeadId: tax.accountHeadId,
		rate: tax.rate?.toString() ?? null,
		taxAmount: tax.chargeType === "Actual" ? (negate ? tax.taxAmount.neg() : tax.taxAmount).toString() : null,
		rowId: tax.rowId,
		includedInPrintRate: tax.includedInPrintRate,
		category: tax.category,
		addDeductTax: tax.addDeductTax,
		costCenterId: tax.costCenterId,
		description: tax.description,
	}));

// Totals of saved rows, recomputed for posting (item facts as they are now).
export function totalsOfRows(
	header: Row,
	items: Row[],
	taxes: Row[],
	facts: { isStockItem: boolean; itemTaxRates: Record<string, string> }[],
) {
	return computeTotals({
		items: items.map((row, n) => ({
			qty: row.qty,
			rate: row.rate,
			conversionFactor: row.conversionFactor,
			isStockItem: facts[n].isStockItem,
			itemTaxRates: facts[n].itemTaxRates,
		})),
		taxes: taxes.map(toTotalsTax),
		conversionRate: header.conversionRate,
		disableRoundedTotal: header.disableRoundedTotal,
	});
}
