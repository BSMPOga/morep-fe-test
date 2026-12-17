import { describe, expect, it } from "vitest";
import { BUYING_FORMS, liveTotals, statusTheme } from "./buying";

describe("buying form totals", () => {
	it("totals what is filled in and skips half-entered rows", () => {
		const totals = liveTotals({
			items: [
				{ itemId: "a", qty: "10", rate: "50" },
				{ itemId: "b", qty: "", rate: "" },
			],
			taxes: [
				{
					chargeType: "On Net Total",
					accountHeadId: "vat",
					rate: "5",
					category: "Total",
					addDeductTax: "Add",
				},
				{ chargeType: "Actual", accountHeadId: "", taxAmount: "30" },
			],
			disableRoundedTotal: false,
		});
		expect(totals.items.map((item) => item.amount.toFixed(2))).toEqual(["500.00", "0.00"]);
		expect(totals.grandTotal.toFixed(2)).toBe("525.00");
		expect(totals.roundedTotal.toFixed(2)).toBe("525.00");
	});

	it("rounds the total unless the document turns it off, and converts to company currency", () => {
		const body = { items: [{ qty: "1", rate: "10.33" }], taxes: [], conversionRate: "1500" };
		expect(liveTotals(body).roundingAdjustment.toFixed(2)).toBe("-0.33");
		expect(liveTotals(body).baseGrandTotal.toFixed(2)).toBe("15495.00");
		expect(liveTotals({ ...body, disableRoundedTotal: true }).roundedTotal.toFixed(2)).toBe("0.00");
	});
});

describe("buying forms", () => {
	it("start a new order dated today, with empty tables", () => {
		const today = new Date().toISOString().slice(0, 10);
		expect(BUYING_FORMS["Purchase Order"].defaults()).toMatchObject({
			transactionDate: today,
			scheduleDate: today,
			items: [],
			taxes: [],
		});
		expect(BUYING_FORMS["Request for Quotation"].priced).toBe(false);
	});

	it("colour statuses as ERPNext's list indicators", () => {
		expect(statusTheme("Pending Approval")).toBe("amber");
		expect(statusTheme("Completed")).toBe("green");
		expect(statusTheme("Overdue")).toBe("red");
		expect(statusTheme("Return")).toBe("blue");
		expect(statusTheme(undefined)).toBe("gray");
	});
});
