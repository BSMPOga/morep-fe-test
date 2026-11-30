import { describe, expect, it } from "vitest";
import { moduleForPath } from "../../desk/registry";
import { masterFor } from "../masters/definitions";
import { TRANSACTION_FORMS } from "../transactions/forms";
import { accountsQuery } from "./reports";

describe("payment terms", () => {
	it("quotations, orders and invoices have a template and a schedule; invoices show what is paid on each term", () => {
		for (const doctype of [
			"Quotation",
			"Sales Order",
			"Sales Invoice",
			"Purchase Order",
			"Purchase Invoice",
		]) {
			const form = TRANSACTION_FORMS[doctype];
			expect(form.header.some((field) => field.key === "paymentTermsTemplateId")).toBe(true);
			const schedule = form.tables.find((table) => table.key === "paymentSchedule")!;
			const keys = schedule.columns.map((column) => column.key);
			expect(keys.includes("outstanding")).toBe(doctype.endsWith("Invoice"));
		}
		expect(TRANSACTION_FORMS["Delivery Note"].tables.some((table) => table.key === "paymentSchedule")).toBe(
			false,
		);
	});

	it("the masters live under Accounts, and receivables can be asked for by term", () => {
		expect(moduleForPath(masterFor("Payment Terms Template")!.path)?.key).toBe("accounts");
		expect(accountsQuery({ asOf: "2026-11-20", basedOnPaymentTerms: true })).toBe(
			"?asOf=2026-11-20&basedOnPaymentTerms=true",
		);
	});
});
