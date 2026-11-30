import { describe, expect, it } from "vitest";
import { moduleForPath } from "../../desk/registry";
import { withLink, type Field } from "../masters/definitions";
import { accountsQuery, reportTable } from "./reports";

describe("accounts", () => {
	it("a party field links to the doctype its party type names", () => {
		const party: Field = { key: "partyId", label: "Party", type: "link", linkBy: "partyType" };
		expect(withLink(party, { partyType: "Supplier" }).link).toBe("Supplier");
		expect(withLink(party, {}).link).toBeUndefined();
	});

	it("report filters become the query; a summary asks for one row per party", () => {
		expect(accountsQuery({ asOf: "2026-11-16", partyId: "", groupBy: true })).toBe(
			"?asOf=2026-11-16&groupBy=party",
		);
		expect(accountsQuery({ groupBy: false })).toBe("");
	});

	it("a statement lays out its trees and totals per period", () => {
		const table = reportTable("profit-and-loss", {
			periods: [{ key: "p0", label: "2026" }],
			income: [{ account: "Income", indent: 0, isGroup: true, values: { p0: "100.00", total: "100.00" } }],
			expense: [],
			totalIncome: { p0: "100.00", total: "100.00" },
			totalExpense: { p0: "0.00", total: "0.00" },
			netProfit: { p0: "100.00", total: "100.00" },
		});
		expect(table.columns.map((column) => column.label)).toEqual(["Account", "2026", "Total"]);
		expect(table.rows.map((row) => [row.cells.account, row.cells.p0, row.strong])).toEqual([
			["Income", "100.00", true],
			["Total Income (Credit)", "100.00", true],
			["Total Expense (Debit)", "0.00", true],
			["Profit for the year", "100.00", true],
		]);
	});

	it("the general ledger opens and closes around its entries", () => {
		const table = reportTable("general-ledger", {
			opening: { debit: "0.00", credit: "0.00", balance: "0.00" },
			rows: [{ voucherNo: "SINV-1", debit: "10.00", credit: "0.00", balance: "10.00" }],
			totals: { debit: "10.00", credit: "0.00" },
			closing: { debit: "10.00", credit: "0.00", balance: "10.00" },
		});
		expect(table.rows.map((row) => row.cells.account ?? row.cells.voucherNo)).toEqual([
			"Opening",
			"SINV-1",
			"Total",
			"Closing (Opening + Total)",
		]);
	});

	it("the accounts module links the payment documents and the reports", () => {
		expect(moduleForPath("/desk/payment-entry")?.key).toBe("accounts");
		expect(moduleForPath("/desk/balance-sheet")?.key).toBe("accounts");
	});
});
