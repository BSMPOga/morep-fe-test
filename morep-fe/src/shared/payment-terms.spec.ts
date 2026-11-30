import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { dateAfter, scheduleFromTerms, settleSchedule, splitByPortion } from "./payment-terms";

const d = (value: number | string) => new Decimal(value);

describe("payment terms", () => {
	it("count due dates from the invoice date or the end of its month", () => {
		expect(dateAfter("Day(s) after invoice date", "2026-01-30", 30, 0)).toBe("2026-03-01");
		expect(dateAfter("Day(s) after the end of the invoice month", "2026-01-15", 10, 0)).toBe("2026-02-10");
		expect(dateAfter("Month(s) after the end of the invoice month", "2026-01-15", 0, 1)).toBe("2026-02-28");
	});

	it("split the total by portion, the last row taking the rounding", () => {
		expect(splitByPortion(d(100), [d("33.3333"), d("33.3333"), d("33.3334")]).map(String)).toEqual([
			"33.33",
			"33.33",
			"33.34",
		]);
	});

	it("make a schedule from a template's terms", () => {
		const rows = scheduleFromTerms(
			[
				{ invoicePortion: "40", dueDateBasedOn: "Day(s) after invoice date", creditDays: 0, creditMonths: 0 },
				{
					invoicePortion: "60",
					dueDateBasedOn: "Day(s) after invoice date",
					creditDays: 30,
					creditMonths: 0,
					discount: "2",
					discountValidityBasedOn: "Day(s) after invoice date",
					discountValidity: 10,
				},
			],
			"2026-03-01",
			d(1000),
			d(1500000),
		);
		expect(
			rows.map((row) => [row.dueDate, String(row.paymentAmount), String(row.basePaymentAmount)]),
		).toEqual([
			["2026-03-01", "400", "600000"],
			["2026-03-31", "600", "900000"],
		]);
		expect(rows[1].discountDate).toBe("2026-03-11");
	});

	it("settle a named term first, then the rest oldest due first", () => {
		const rows = [
			{ paymentTermId: "a", dueDate: "2026-01-01", basePaymentAmount: d(400) },
			{ paymentTermId: "b", dueDate: "2026-02-01", basePaymentAmount: d(600) },
		];
		const named = settleSchedule(rows, new Map([["b", d(100)]]), d(500));
		expect(named.map((row) => [String(row.paidAmount), String(row.outstanding)])).toEqual([
			["400", "0"],
			["100", "500"],
		]);
		const fifo = settleSchedule(rows, new Map(), d(450));
		expect(fifo.map((row) => String(row.outstanding))).toEqual(["0", "550"]);
	});
});
