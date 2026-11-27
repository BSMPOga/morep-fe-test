import { describe, expect, it } from "vitest";
import { computeTotals, type TotalsTax } from "./transactions";

const str = (values: { toFixed(places: number): string }[]) => values.map((value) => value.toFixed(2));

describe("computeTotals", () => {
	// ERPNext's purchase invoice test record, restated: an Actual valuation charge, a valuation-only tax, an item tax
	// override, previous-row charges and a deduction.
	const taxes: TotalsTax[] = [
		{ chargeType: "Actual", accountHeadId: "shipping", taxAmount: "100", category: "Valuation and Total" },
		{ chargeType: "On Net Total", accountHeadId: "customs", rate: "10", category: "Valuation" },
		{ chargeType: "On Net Total", accountHeadId: "excise", rate: "12", category: "Total" },
		{ chargeType: "On Previous Row Amount", accountHeadId: "cess", rate: "2", rowId: 3, category: "Total" },
		{
			chargeType: "On Previous Row Amount",
			accountHeadId: "sh-cess",
			rate: "1",
			rowId: 3,
			category: "Total",
		},
		{ chargeType: "On Previous Row Total", accountHeadId: "cst", rate: "2", rowId: 5, category: "Total" },
		{ chargeType: "On Net Total", accountHeadId: "vat", rate: "12.5", category: "Total" },
		{
			chargeType: "On Previous Row Total",
			accountHeadId: "discount",
			rate: "10",
			rowId: 7,
			category: "Total",
			addDeductTax: "Deduct",
		},
	];
	const items = [
		{ qty: "10", rate: "50", conversionFactor: "1", isStockItem: true, itemTaxRates: { excise: "10" } },
		{ qty: "5", rate: "150", conversionFactor: "1", isStockItem: true },
	];

	it("computes ERPNext's worked example: taxes, totals, rounding and valuation", () => {
		const totals = computeTotals({ items, taxes, conversionRate: "1" });
		expect(str(totals.taxes.map((tax) => tax.taxAmount))).toEqual([
			"100.00",
			"125.00",
			"140.00",
			"2.80",
			"1.40",
			"29.88",
			"156.25",
			"168.03",
		]);
		expect(str(totals.taxes.map((tax) => tax.total))).toEqual([
			"1350.00",
			"1350.00",
			"1490.00",
			"1492.80",
			"1494.20",
			"1524.08",
			"1680.33",
			"1512.30",
		]);
		expect(totals.baseNetTotal.toFixed(2)).toBe("1250.00");
		expect(totals.taxesAndChargesAdded.toFixed(2)).toBe("430.33");
		expect(totals.taxesAndChargesDeducted.toFixed(2)).toBe("168.03");
		expect(totals.grandTotal.toFixed(2)).toBe("1512.30");
		expect(totals.roundedTotal.toFixed(2)).toBe("1512.00");
		expect(totals.roundingAdjustment.toFixed(2)).toBe("-0.30");
		expect(str(totals.items.map((item) => item.itemTaxAmount))).toEqual(["90.00", "135.00"]);
		expect(str(totals.items.map((item) => item.valuationRate))).toEqual(["59.00", "177.00"]);
	});

	it("leaves the rounded total at zero when rounding is turned off", () => {
		const totals = computeTotals({ items, taxes, disableRoundedTotal: true });
		expect(totals.roundedTotal.toFixed(2)).toBe("0.00");
		expect(totals.roundingAdjustment.toFixed(2)).toBe("0.00");
	});

	it("takes an inclusive tax out of the rate", () => {
		const totals = computeTotals({
			items: [{ qty: "1", rate: "105" }],
			taxes: [{ chargeType: "On Net Total", accountHeadId: "vat", rate: "5", includedInPrintRate: true }],
		});
		expect(totals.items[0].netAmount.toFixed(2)).toBe("100.00");
		expect(totals.taxes[0].taxAmount.toFixed(2)).toBe("5.00");
		expect(totals.grandTotal.toFixed(2)).toBe("105.00");
	});

	it("converts to company currency and uses the list rate less its discount", () => {
		const totals = computeTotals({
			items: [{ qty: "2", priceListRate: "60", discountPercentage: "10", conversionFactor: "12" }],
			taxes: [],
			conversionRate: "1500",
		});
		expect(totals.items[0].rate.toFixed(2)).toBe("54.00");
		expect(totals.items[0].stockQty.toString()).toBe("24");
		expect(totals.grandTotal.toFixed(2)).toBe("108.00");
		expect(totals.baseGrandTotal.toFixed(2)).toBe("162000.00");
	});

	it("keeps negative quantities negative, for returns", () => {
		const totals = computeTotals({
			items: [{ qty: "-2", rate: "50", isStockItem: true, conversionFactor: "1" }],
			taxes: [{ chargeType: "On Net Total", accountHeadId: "vat", rate: "5", category: "Total" }],
		});
		expect(totals.netTotal.toFixed(2)).toBe("-100.00");
		expect(totals.grandTotal.toFixed(2)).toBe("-105.00");
		expect(totals.items[0].valuationRate.toFixed(2)).toBe("50.00");
	});
});

describe("computeTotals discounts", () => {
	it("takes a per-unit discount amount off the list rate after the percentage", () => {
		const totals = computeTotals({
			items: [{ qty: "2", priceListRate: "50", discountPercentage: "10", discountAmount: "1" }],
			taxes: [],
		});
		expect(totals.items[0].rate.toFixed(2)).toBe("44.00");
		expect(totals.grandTotal.toFixed(2)).toBe("88.00");
	});
});
