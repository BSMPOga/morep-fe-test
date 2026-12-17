import { allocate, type OutstandingVoucher } from "../../shared";
import { ago, Body, Seed, today, year } from "./client";

// Accounts: payments in and out, an advance reconciled to invoices, an internal transfer, journals, the bank
// statement matched and cleared, and last year's books closed. Runs last, once every invoice exists.
export async function seedAccounts(s: Seed): Promise<void> {
	if (await s.hasDocuments("Payment Reconciliation")) return;
	const account = (name: string) => s.id("Account", name);
	const zenith = await account("Zenith Bank Current");
	const gtb = await account("GTBank Payroll");
	const customer = (name: string) => s.id("Customer", name);
	const supplier = (name: string) => s.id("Supplier", name);
	const outstanding = (partyType: string, partyId: string) =>
		s.get<OutstandingVoucher[]>(`/accounts/outstanding?partyType=${partyType}&partyId=${partyId}`);

	// Habitat Homes pays an advance; the reconciliation allocates it to their oldest invoices.
	const habitat = await customer("Habitat Homes Ltd");
	const advance = await s.submit("Payment Entry", {
		paymentType: "Receive",
		postingDate: ago(14),
		partyType: "Customer",
		partyId: habitat,
		paidToId: zenith,
		paidAmount: "2500000",
		referenceNo: "HAB-ADV-0091",
		referenceDate: ago(14),
		remarks: "Advance against show apartment furniture",
	});
	const allocations = allocate(await outstanding("Customer", habitat));
	if (allocations.length) {
		await s.submit("Payment Reconciliation", {
			partyType: "Customer",
			partyId: habitat,
			postingDate: ago(13),
			allocations,
		});
	}

	// The Ministry settles its opening balance by bank transfer (a part payment).
	const ministry = await customer("Lagos State Ministry of Education");
	const ministryOpen = await outstanding("Customer", ministry);
	const opening = ministryOpen.find((row) => row.voucherType === "Journal Entry");
	if (opening) {
		await s.submit("Payment Entry", {
			paymentType: "Receive",
			postingDate: ago(12),
			partyType: "Customer",
			partyId: ministry,
			paidToId: zenith,
			paidAmount: "1500000",
			referenceNo: "TSA-778201",
			referenceDate: ago(12),
			references: [
				{ referenceType: "Journal Entry", referenceId: opening.voucherId, allocatedAmount: "1500000" },
			],
		});
	}

	// Aba Textiles' fabric bill (less the debit note), paid by transfer.
	const aba = await supplier("Aba Textiles");
	const abaBill = (await outstanding("Supplier", aba)).find((row) => row.voucherType === "Purchase Invoice");
	if (abaBill) {
		await s.fromSubmitted("Payment Entry", "Purchase Invoice", abaBill.voucherNo, {}, (p: Body) => ({
			...p,
			postingDate: ago(11),
			paidFromId: zenith,
			referenceNo: "ZEN-TRF-31877",
			referenceDate: ago(11),
		}));
	}
	// An advance to Swift Logistics against future deliveries.
	await s.submit("Payment Entry", {
		paymentType: "Pay",
		postingDate: ago(9),
		partyType: "Supplier",
		partyId: await supplier("Swift Logistics"),
		paidFromId: zenith,
		paidAmount: "250000",
		referenceNo: "ZEN-TRF-32004",
		referenceDate: ago(9),
	});
	// Payroll funding moved to the GTBank account.
	const transfer = await s.submit("Payment Entry", {
		paymentType: "Internal Transfer",
		postingDate: ago(8),
		paidFromId: zenith,
		paidToId: gtb,
		paidAmount: "3000000",
		referenceNo: "ZEN-INT-5530",
		referenceDate: ago(8),
		remarks: "Fund payroll account",
	});

	// Journals: rent accrued, bank charges, and a draft depreciation correction left for review.
	await s.submit("Journal Entry", {
		postingDate: ago(7),
		voucherType: "Journal Entry",
		userRemark: "Showroom rent for the quarter",
		lines: [
			{
				accountId: await account("Office Rent"),
				debit: "1800000",
				costCenterId: await s.id("Cost Center", "Lagos Showroom"),
			},
			{ accountId: await account("Accrued Expenses"), credit: "1800000" },
		],
	});
	const charges = await s.submit("Journal Entry", {
		postingDate: ago(5),
		voucherType: "Bank Entry",
		chequeNo: "SMS-CHG-11",
		chequeDate: ago(5),
		userRemark: "Bank charges and SMS alerts",
		lines: [
			{ accountId: await account("Bank Charges"), debit: "18750" },
			{ accountId: zenith, credit: "18750" },
		],
	});
	await s.draft("Journal Entry", {
		postingDate: today(),
		voucherType: "Journal Entry",
		userRemark: "Reclassify showroom display costs (awaiting approval)",
		lines: [
			{ accountId: await account("Showroom Display Costs"), debit: "75000" },
			{ accountId: await account("Marketing Expenses"), credit: "75000" },
		],
	});

	// ---- bank statement lines ----
	const bankAccount = await s.id("Bank Account", "Zenith Operating");
	const line = (body: Body) =>
		s.submit("Bank Transaction", { bankAccountId: bankAccount, deposit: "0", withdrawal: "0", ...body });
	const deposit = await line({
		date: ago(14),
		deposit: "2500000",
		description: "HABITAT HOMES LTD ADV",
		referenceNumber: "HAB-ADV-0091",
		transactionId: "ZEN-STMT-0001",
	});
	await s.action("Bank Transaction", deposit.name, "reconcile", {
		vouchers: [{ paymentDocument: "Payment Entry", paymentEntryId: advance.id }],
	});
	const charge = await line({
		date: ago(5),
		withdrawal: "18750",
		description: "SMS ALERT AND COT CHARGES",
		transactionId: "ZEN-STMT-0002",
	});
	await s.action("Bank Transaction", charge.name, "reconcile", {
		vouchers: [{ paymentDocument: "Journal Entry", paymentEntryId: charges.id }],
	});
	await line({
		date: ago(8),
		withdrawal: "3000000",
		description: "TRF TO GTB PAYROLL",
		referenceNumber: "ZEN-INT-5530",
		transactionId: "ZEN-STMT-0003",
	});
	// Not yet matched: an unknown deposit to investigate.
	await line({
		date: ago(2),
		deposit: "120000",
		description: "POS SETTLEMENT 0021",
		transactionId: "ZEN-STMT-0004",
	});
	// The internal transfer cleared by hand from Bank Clearance.
	await s.post("/accounts/bank-clearance", {
		entries: [{ paymentDocument: "Payment Entry", paymentEntryId: transfer.id, clearanceDate: ago(7) }],
	});

	// Close last year: its profit moves into Retained Earnings.
	await s.submit("Period Closing Voucher", {
		fiscalYearId: await s.id("Fiscal Year", String(year - 1)),
		closingAccountHeadId: await account("Retained Earnings"),
		remarks: `Year-end closing ${year - 1}`,
	});
}
