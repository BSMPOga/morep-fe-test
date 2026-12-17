import { describe, expect, it } from "vitest";
import { totalsRow, type ReportField } from "./reports";

describe("totalsRow", () => {
	const columns: ReportField[] = [
		{ key: "name", label: "Name", type: "text" },
		{ key: "amount", label: "Amount", type: "number" },
		{ key: "qty", label: "Qty", type: "number" },
	];

	it("sums number columns without float drift and leaves others empty", () => {
		const rows = [
			{ name: "A", amount: "0.1", qty: 2 },
			{ name: "B", amount: "0.2", qty: null },
			{ name: "C", amount: "100.000000", qty: "-5" },
		];
		expect(totalsRow(columns, rows)).toEqual({ name: null, amount: "100.3", qty: "-3" });
	});

	it("gives zero for no rows and handles negatives below one", () => {
		expect(totalsRow(columns, [])).toEqual({ name: null, amount: "0", qty: "0" });
		expect(totalsRow(columns, [{ amount: "-0.25", qty: "0.5" }])).toMatchObject({
			amount: "-0.25",
			qty: "0.5",
		});
	});
});
