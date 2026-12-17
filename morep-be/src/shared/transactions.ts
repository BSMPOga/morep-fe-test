import Decimal from "decimal.js";

// Totals of a priced transaction (quotation, order, invoice): item amounts, taxes and charges, grand and rounded
// totals, in the document's currency and in the company's. The API stores what this returns and the forms show it
// live, so both use this one implementation. Restated from ERPNext's taxes-and-totals rules.

export type ChargeType = "Actual" | "On Net Total" | "On Previous Row Amount" | "On Previous Row Total";
export type TaxCategory = "Total" | "Valuation" | "Valuation and Total";

export interface TotalsItem {
	qty: Decimal.Value;
	rate?: Decimal.Value | null;
	priceListRate?: Decimal.Value | null;
	discountPercentage?: Decimal.Value | null;
	// Per unit, off the list rate after the percentage (a pricing rule's discount amount).
	discountAmount?: Decimal.Value | null;
	conversionFactor?: Decimal.Value | null;
	isStockItem?: boolean;
	// Rates from the item's tax template, by account id. They replace the tax row's rate for this item.
	itemTaxRates?: Record<string, Decimal.Value>;
}

export interface TotalsTax {
	chargeType: ChargeType;
	accountHeadId: string;
	rate?: Decimal.Value | null;
	// The amount of an Actual charge.
	taxAmount?: Decimal.Value | null;
	rowId?: number | null;
	includedInPrintRate?: boolean;
	// Buying only: what the charge counts towards, and whether it adds or deducts.
	category?: TaxCategory;
	addDeductTax?: "Add" | "Deduct";
}

export interface TotalsInput {
	items: TotalsItem[];
	taxes: TotalsTax[];
	conversionRate?: Decimal.Value | null;
	disableRoundedTotal?: boolean;
}

export interface ItemTotals {
	rate: Decimal;
	amount: Decimal;
	netRate: Decimal;
	netAmount: Decimal;
	baseRate: Decimal;
	baseAmount: Decimal;
	baseNetRate: Decimal;
	baseNetAmount: Decimal;
	stockQty: Decimal;
	// Valuation charges on the row, in company currency. Zero for non-stock items.
	itemTaxAmount: Decimal;
	// Per stock unit, in company currency: (base net amount + item tax amount) / stock qty.
	valuationRate: Decimal;
	// Each valuation charge's share of this row, in company currency, by tax row index (0-based).
	valuationShares: Decimal[];
}

export interface TaxTotals {
	taxAmount: Decimal;
	total: Decimal;
	baseTaxAmount: Decimal;
	baseTotal: Decimal;
}

export interface Totals {
	items: ItemTotals[];
	taxes: TaxTotals[];
	totalQty: Decimal;
	total: Decimal;
	baseTotal: Decimal;
	netTotal: Decimal;
	baseNetTotal: Decimal;
	taxesAndChargesAdded: Decimal;
	baseTaxesAndChargesAdded: Decimal;
	taxesAndChargesDeducted: Decimal;
	baseTaxesAndChargesDeducted: Decimal;
	totalTaxesAndCharges: Decimal;
	baseTotalTaxesAndCharges: Decimal;
	grandTotal: Decimal;
	baseGrandTotal: Decimal;
	roundingAdjustment: Decimal;
	baseRoundingAdjustment: Decimal;
	roundedTotal: Decimal;
	baseRoundedTotal: Decimal;
}

const ZERO = new Decimal(0);
const d = (value: Decimal.Value | null | undefined) => new Decimal(value == null || value === "" ? 0 : value);
// Currency amounts have two decimal places, as ERPNext's default currency precision.
export const round2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const isValuation = (tax: TotalsTax) =>
	tax.category === "Valuation" || tax.category === "Valuation and Total";
const counted = (tax: TotalsTax) => tax.category !== "Valuation";
const sign = (tax: TotalsTax) => (tax.addDeductTax === "Deduct" ? -1 : 1);
// What a tax adds to the running total: nothing when it is for valuation only, negative when it deducts.
const effect = (tax: TotalsTax, amount: Decimal) => (counted(tax) ? amount.mul(sign(tax)) : ZERO);
const taxRate = (tax: TotalsTax, item: TotalsItem) => d(item.itemTaxRates?.[tax.accountHeadId] ?? tax.rate);

export function computeTotals(input: TotalsInput): Totals {
	const conversion = input.conversionRate ? d(input.conversionRate) : new Decimal(1);
	const base = (value: Decimal) => round2(value.mul(conversion));
	const { taxes } = input;

	// 1. Rates and amounts. A typed rate wins; otherwise the list rate less its discount.
	const rows = input.items.map((item) => {
		const qty = d(item.qty);
		let rate = d(item.rate);
		if (rate.isZero() && !d(item.priceListRate).isZero()) {
			rate = round2(
				d(item.priceListRate)
					.mul(new Decimal(1).minus(d(item.discountPercentage).div(100)))
					.minus(d(item.discountAmount)),
			);
		}
		const amount = round2(rate.mul(qty));
		return {
			item,
			qty,
			rate,
			amount,
			netAmount: amount,
			unroundedNet: null as Decimal | null,
			stockQty: qty.mul(item.conversionFactor ? d(item.conversionFactor) : 1),
		};
	});

	// 2. Taxes included in the rate come out of the amount first: net = amount / (1 + sum of inclusive fractions).
	if (taxes.some((tax) => tax.includedInPrintRate)) {
		for (const row of rows) {
			const fractions: Decimal[] = [];
			const grandFractions: Decimal[] = [];
			taxes.forEach((tax, i) => {
				let fraction = ZERO;
				if (tax.includedInPrintRate) {
					const rate = taxRate(tax, row.item).div(100);
					if (tax.chargeType === "On Net Total") fraction = rate;
					else if (tax.chargeType === "On Previous Row Amount")
						fraction = rate.mul(fractions[tax.rowId! - 1]);
					else if (tax.chargeType === "On Previous Row Total") {
						fraction = rate.mul(grandFractions[tax.rowId! - 1]);
					}
					fraction = fraction.mul(sign(tax));
				}
				fractions.push(fraction);
				grandFractions.push((i === 0 ? new Decimal(1) : grandFractions[i - 1]).plus(fraction));
			});
			const slope = fractions.reduce((sum, value) => sum.plus(value), ZERO);
			if (!slope.isZero() && !row.qty.isZero()) {
				row.unroundedNet = row.amount.div(slope.plus(1));
				row.netAmount = round2(row.unroundedNet);
			}
		}
	}

	const netTotal = rows.reduce((sum, row) => sum.plus(row.netAmount), ZERO);
	const total = rows.reduce((sum, row) => sum.plus(row.amount), ZERO);

	// 3. Each tax, item by item. Actual charges split by net amount; the last item takes what rounding leaves.
	const taxAmounts = taxes.map(() => ZERO);
	const shares = rows.map(() => taxes.map(() => ZERO));
	const actualLeft = taxes.map((tax) => (tax.chargeType === "Actual" ? round2(d(tax.taxAmount)) : ZERO));
	rows.forEach((row, n) => {
		const current: Decimal[] = [];
		const running: Decimal[] = [];
		taxes.forEach((tax, i) => {
			const rate = taxRate(tax, row.item).div(100);
			let amount: Decimal;
			if (tax.chargeType === "Actual") {
				amount = netTotal.isZero() ? ZERO : row.netAmount.mul(round2(d(tax.taxAmount))).div(netTotal);
				actualLeft[i] = actualLeft[i].minus(amount);
				if (n === rows.length - 1) amount = amount.plus(actualLeft[i]);
			} else if (tax.chargeType === "On Net Total") {
				amount = rate.mul(tax.includedInPrintRate && row.unroundedNet ? row.unroundedNet : row.netAmount);
			} else if (tax.chargeType === "On Previous Row Amount") {
				amount = rate.mul(current[tax.rowId! - 1]);
			} else {
				amount = rate.mul(running[tax.rowId! - 1]);
			}
			current.push(amount);
			taxAmounts[i] = taxAmounts[i].plus(amount);
			shares[n][i] = amount.mul(sign(tax));
			running.push((i === 0 ? row.netAmount : running[i - 1]).plus(effect(tax, amount)));
		});
	});

	// 4. Round each tax and run the totals.
	const taxTotals: TaxTotals[] = [];
	taxes.forEach((tax, i) => {
		const taxAmount = round2(taxAmounts[i]);
		const previous = i === 0 ? netTotal : taxTotals[i - 1].total;
		const runningTotal = round2(previous.plus(effect(tax, taxAmount)));
		taxTotals.push({
			taxAmount,
			total: runningTotal,
			baseTaxAmount: base(taxAmount),
			baseTotal: base(runningTotal),
		});
	});

	// Inclusive taxes can leave a cent between the typed amounts and the taxes' total; it goes on the grand total.
	let grandTotalDiff = ZERO;
	if (taxes.some((tax) => tax.includedInPrintRate)) {
		const nonInclusive = taxes.reduce(
			(sum, tax, i) => (tax.includedInPrintRate ? sum : sum.plus(effect(tax, taxTotals[i].taxAmount))),
			ZERO,
		);
		const diff = round2(total.plus(nonInclusive).minus(taxTotals[taxTotals.length - 1].total));
		if (diff.abs().lte(0.05)) grandTotalDiff = diff;
	}

	const grandTotal = taxes.length ? taxTotals[taxTotals.length - 1].total.plus(grandTotalDiff) : netTotal;
	const totalTaxesAndCharges = taxes.length ? round2(grandTotal.minus(netTotal).minus(grandTotalDiff)) : ZERO;
	let added = ZERO;
	let deducted = ZERO;
	taxes.forEach((tax, i) => {
		if (!counted(tax)) return;
		if (tax.addDeductTax === "Deduct") deducted = deducted.plus(taxTotals[i].taxAmount);
		else added = added.plus(taxTotals[i].taxAmount);
	});

	const baseNetAmounts = rows.map((row) => base(row.netAmount));
	const baseNetTotal = baseNetAmounts.reduce((sum, value) => sum.plus(value), ZERO);
	const baseGrandTotal = added.isZero() && deducted.isZero() ? baseNetTotal : base(grandTotal);

	// 5. Rounded total: whole currency units, unless the document turns it off.
	let roundedTotal = ZERO;
	let roundingAdjustment = ZERO;
	if (!input.disableRoundedTotal) {
		roundedTotal = grandTotal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
		roundingAdjustment = round2(roundedTotal.minus(grandTotal));
	}

	// 6. Valuation: each valuation charge splits over the items (the last takes the rounding remainder); stock items
	// carry their share into their valuation rate.
	const valuationShares = rows.map(() => taxes.map(() => ZERO));
	taxes.forEach((tax, i) => {
		if (!isValuation(tax)) return;
		let left = taxTotals[i].baseTaxAmount.mul(sign(tax));
		rows.forEach((_, n) => {
			const share = n === rows.length - 1 ? left : base(shares[n][i]);
			valuationShares[n][i] = share;
			left = left.minus(share);
		});
	});

	const items = rows.map((row, n): ItemTotals => {
		const netRate = row.qty.isZero() ? row.rate : round2(row.netAmount.div(row.qty));
		const itemTaxAmount = row.item.isStockItem
			? valuationShares[n].reduce((sum, value) => sum.plus(value), ZERO)
			: ZERO;
		const valuationRate =
			row.item.isStockItem && !row.stockQty.isZero()
				? baseNetAmounts[n].plus(itemTaxAmount).div(row.stockQty)
				: ZERO;
		return {
			rate: row.rate,
			amount: row.amount,
			netRate,
			netAmount: row.netAmount,
			baseRate: base(row.rate),
			baseAmount: base(row.amount),
			baseNetRate: base(netRate),
			baseNetAmount: baseNetAmounts[n],
			stockQty: row.stockQty,
			itemTaxAmount,
			valuationRate,
			valuationShares: row.item.isStockItem ? valuationShares[n] : taxes.map(() => ZERO),
		};
	});

	return {
		items,
		taxes: taxTotals,
		totalQty: rows.reduce((sum, row) => sum.plus(row.qty), ZERO),
		total,
		baseTotal: rows.reduce((sum, row) => sum.plus(base(row.amount)), ZERO),
		netTotal,
		baseNetTotal,
		taxesAndChargesAdded: added,
		baseTaxesAndChargesAdded: base(added),
		taxesAndChargesDeducted: deducted,
		baseTaxesAndChargesDeducted: base(deducted),
		totalTaxesAndCharges,
		baseTotalTaxesAndCharges: base(totalTaxesAndCharges),
		grandTotal,
		baseGrandTotal,
		roundingAdjustment,
		baseRoundingAdjustment: base(roundingAdjustment),
		roundedTotal,
		baseRoundedTotal: base(roundedTotal),
	};
}
