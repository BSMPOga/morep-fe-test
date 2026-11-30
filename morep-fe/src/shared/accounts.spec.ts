import { describe, expect, it } from "vitest";
import { allocate, type OutstandingVoucher } from "./accounts";

const voucher = (
	voucherNo: string,
	outstanding: string,
	postingDate: string,
	voucherType = "Sales Invoice",
) =>
	({
		voucherType,
		voucherId: voucherNo,
		voucherNo,
		postingDate,
		dueDate: null,
		outstanding,
	}) satisfies OutstandingVoucher;

describe("reconciliation allocate", () => {
	it("pays the oldest invoices first with the oldest payments", () => {
		const out = allocate([
			voucher("SINV-2", "150", "2026-02-01"),
			voucher("PAY-1", "-300", "2026-01-15", "Payment Entry"),
			voucher("SINV-1", "200", "2026-01-01"),
			voucher("CN-1", "-20", "2026-03-01"),
		]);
		expect(out).toEqual([
			{
				referenceType: "Payment Entry",
				referenceId: "PAY-1",
				invoiceType: "Sales Invoice",
				invoiceId: "SINV-1",
				allocatedAmount: "200",
			},
			{
				referenceType: "Payment Entry",
				referenceId: "PAY-1",
				invoiceType: "Sales Invoice",
				invoiceId: "SINV-2",
				allocatedAmount: "100",
			},
			{
				referenceType: "Sales Invoice",
				referenceId: "CN-1",
				invoiceType: "Sales Invoice",
				invoiceId: "SINV-2",
				allocatedAmount: "20",
			},
		]);
	});

	it("allocates nothing without both sides", () => {
		expect(allocate([voucher("SINV-1", "200", "2026-01-01")])).toEqual([]);
	});
});
