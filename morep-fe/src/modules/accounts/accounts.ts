import {
	BANK_VOUCHER_TYPES,
	JOURNAL_VOUCHER_TYPES,
	PARTY_TYPES,
	PAYMENT_SIDE_TYPES,
	PAYMENT_TYPES,
	REFERENCE_TYPES,
	type AccountsDoctype,
} from "../../shared";
import type { Field } from "../masters/definitions";
import { leaf, today, type BuyingForm } from "../buying/buying";

// The accounts forms: journal entries, payment entries, payment reconciliations and period closing vouchers. A party
// field links to a customer or supplier as its party type says; a reference links to the document its type names.
// Totals, outstanding amounts and what is unallocated are worked out by the API.

const account = (key: string, label: string, pick = leaf, extra: Partial<Field> = {}): Field => ({
	key,
	label,
	type: "link",
	link: "Account",
	pick,
	...extra,
});
const costCenter: Field = {
	key: "costCenterId",
	label: "Cost Center",
	type: "link",
	link: "Cost Center",
	pick: leaf,
};
const postingDate: Field = { key: "postingDate", label: "Posting Date", type: "date", required: true };
const partyType: Field = { key: "partyType", label: "Party Type", type: "select", options: PARTY_TYPES };
const party: Field = { key: "partyId", label: "Party", type: "link", linkBy: "partyType" };
const total = (key: string, label: string): Field => ({
	key,
	label,
	type: "decimal",
	readOnly: true,
	section: "Totals",
});

export const ACCOUNTS_FORMS: Record<AccountsDoctype | "Bank Transaction", BuyingForm> = {
	"Bank Transaction": {
		header: [
			{ key: "date", label: "Date", type: "date", required: true },
			{
				key: "bankAccountId",
				label: "Bank Account",
				type: "link",
				link: "Bank Account",
				pick: (option) => !option.disabled,
				required: true,
			},
			{ key: "deposit", label: "Deposit", type: "decimal" },
			{ key: "withdrawal", label: "Withdrawal", type: "decimal" },
			{ key: "description", label: "Description", type: "text" },
			{ key: "referenceNumber", label: "Reference Number", type: "data" },
			{ key: "transactionId", label: "Transaction ID", type: "data" },
			total("allocatedAmount", "Allocated Amount"),
			total("unallocatedAmount", "Unallocated Amount"),
		],
		tables: [
			{
				key: "payments",
				label: "Payment Entries",
				columns: [
					{
						key: "paymentDocument",
						label: "Payment Document",
						type: "select",
						options: BANK_VOUCHER_TYPES,
						required: true,
					},
					{
						key: "paymentEntryId",
						label: "Payment Entry",
						type: "link",
						linkBy: "paymentDocument",
						required: true,
					},
					{ key: "allocatedAmount", label: "Allocated Amount", type: "decimal", readOnly: true },
				],
			},
		],
		priced: false,
		defaults: () => ({ date: today(), payments: [] }),
	},
	"Journal Entry": {
		header: [
			{
				key: "voucherType",
				label: "Entry Type",
				type: "select",
				options: JOURNAL_VOUCHER_TYPES.filter((type) => type !== "Depreciation Entry"),
				required: true,
			},
			postingDate,
			{ key: "chequeNo", label: "Reference Number", type: "data" },
			{ key: "chequeDate", label: "Reference Date", type: "date" },
			{ key: "userRemark", label: "User Remark", type: "text" },
			total("totalDebit", "Total Debit"),
			total("totalCredit", "Total Credit"),
		],
		tables: [
			{
				key: "lines",
				label: "Accounting Entries",
				columns: [
					account("accountId", "Account", leaf, { required: true }),
					partyType,
					party,
					costCenter,
					{ key: "debit", label: "Debit", type: "decimal" },
					{ key: "credit", label: "Credit", type: "decimal" },
					{ key: "referenceType", label: "Reference Type", type: "select", options: REFERENCE_TYPES },
					{ key: "referenceId", label: "Reference Name", type: "link", linkBy: "referenceType" },
				],
			},
		],
		priced: false,
		defaults: () => ({ voucherType: "Journal Entry", postingDate: today(), lines: [] }),
	},
	"Payment Entry": {
		header: [
			{ key: "paymentType", label: "Payment Type", type: "select", options: PAYMENT_TYPES, required: true },
			postingDate,
			{ ...partyType, section: "Payment From / To" },
			{ ...party, section: "Payment From / To" },
			account("paidFromId", "Account Paid From", leaf, { section: "Accounts" }),
			account("paidToId", "Account Paid To", leaf, { section: "Accounts" }),
			{ key: "paidAmount", label: "Paid Amount", type: "decimal", required: true, section: "Amount" },
			{ key: "referenceNo", label: "Cheque/Reference No", type: "data", section: "Transaction ID" },
			{ key: "referenceDate", label: "Cheque/Reference Date", type: "date", section: "Transaction ID" },
			{ key: "remarks", label: "Remarks", type: "text", section: "More Info" },
			total("totalAllocatedAmount", "Total Allocated Amount"),
			total("totalDeductions", "Total Deductions"),
			total("unallocatedAmount", "Unallocated Amount"),
		],
		tables: [
			{
				key: "references",
				label: "Payment References",
				columns: [
					{ key: "referenceType", label: "Type", type: "select", options: REFERENCE_TYPES, required: true },
					{ key: "referenceId", label: "Name", type: "link", linkBy: "referenceType", required: true },
					{ key: "paymentTermId", label: "Payment Term", type: "link", link: "Payment Term" },
					{ key: "outstandingAmount", label: "Outstanding", type: "decimal", readOnly: true },
					{ key: "allocatedAmount", label: "Allocated", type: "decimal", required: true },
				],
			},
			{
				key: "deductions",
				label: "Deductions or Loss",
				columns: [
					account("accountId", "Account", leaf, { required: true }),
					costCenter,
					{ key: "amount", label: "Amount", type: "decimal", required: true },
				],
			},
		],
		priced: false,
		defaults: () => ({
			paymentType: "Receive",
			postingDate: today(),
			partyType: "Customer",
			references: [],
			deductions: [],
		}),
	},
	"Payment Reconciliation": {
		header: [
			{ ...partyType, required: true },
			{ ...party, required: true },
			account(
				"accountId",
				"Receivable / Payable Account",
				(option) => leaf(option) && ["Receivable", "Payable"].includes(String(option.accountType)),
			),
			postingDate,
		],
		tables: [
			{
				key: "allocations",
				label: "Allocation",
				columns: [
					{ key: "referenceType", label: "Reference Type", type: "select", options: PAYMENT_SIDE_TYPES },
					{ key: "referenceId", label: "Reference Name", type: "link", linkBy: "referenceType" },
					{ key: "invoiceType", label: "Invoice Type", type: "select", options: REFERENCE_TYPES },
					{ key: "invoiceId", label: "Invoice Number", type: "link", linkBy: "invoiceType" },
					{ key: "allocatedAmount", label: "Allocated Amount", type: "decimal" },
				],
			},
		],
		priced: false,
		defaults: () => ({ partyType: "Customer", postingDate: today(), allocations: [] }),
	},
	"Period Closing Voucher": {
		header: [
			{
				key: "fiscalYearId",
				label: "Closing Fiscal Year",
				type: "link",
				link: "Fiscal Year",
				required: true,
			},
			{ key: "periodStartDate", label: "Period Start Date", type: "date", readOnly: true },
			{ key: "periodEndDate", label: "Period End Date", type: "date" },
			account(
				"closingAccountHeadId",
				"Closing Account Head",
				(option) => leaf(option) && ["Liability", "Equity"].includes(String(option.rootType)),
			),
			{ key: "remarks", label: "Remarks", type: "text" },
		],
		tables: [],
		priced: false,
		defaults: () => ({}),
	},
};
