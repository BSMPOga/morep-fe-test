import Decimal from "decimal.js";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { Document } from "../../platform/entities/document.entity";
import {
	Account,
	BankAccount,
	Project,
	Child,
	CostCenter,
	FiscalYear,
	PaymentTerm,
} from "../../setup/entities/masters.entity";
import {
	DocumentHeader,
	linkId,
	money,
	restrict,
	text,
} from "../../transactions/entities/transaction.entity";

// Journal entries, payment entries, payment reconciliations and period closing vouchers. A party is a customer or a
// supplier (`partyType` + `partyId`); a reference points at the document allocated against.

@Entity("journal_entries")
@Index("IDX_journal_entries_company_date", ["companyId", "postingDate"])
export class JournalEntry extends DocumentHeader {
	// When the bank cleared it: set by bank reconciliation (fully matched) or by hand (Bank Clearance).
	@Column({ type: "date", nullable: true })
	clearanceDate!: string | null;

	@Column({ type: "date" })
	postingDate!: string;

	@Column()
	voucherType!: string;

	@Column({ type: "varchar", nullable: true }) chequeNo!: string | null;
	@Column({ type: "date", nullable: true }) chequeDate!: string | null;
	@Column(text) userRemark!: string | null;
	@Column({ default: false }) isOpening!: boolean;
	@Column(money) totalDebit!: Decimal;
	@Column(money) totalCredit!: Decimal;
}

@Entity("journal_entry_lines")
@Index("IDX_journal_entry_lines_company_parent", ["companyId", "parentId"])
@Index("IDX_journal_entry_lines_company_reference", ["companyId", "referenceId"])
export class JournalEntryLine extends Child {
	@ManyToOne(() => JournalEntry, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: JournalEntry;

	@Column({ type: "uuid" })
	accountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accountId" })
	account?: Account;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column({ type: "varchar", nullable: true }) partyType!: string | null;
	@Column(linkId) partyId!: string | null;
	@Column(money) debit!: Decimal;
	@Column(money) credit!: Decimal;
	@Column({ type: "varchar", nullable: true }) referenceType!: string | null;

	@Column(linkId)
	referenceId!: string | null;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "referenceId" })
	reference?: Document;

	@Column(linkId)
	projectId!: string | null;

	@ManyToOne(() => Project, restrict)
	@JoinColumn({ name: "projectId" })
	project?: Project;
}

@Entity("payment_entries")
@Index("IDX_payment_entries_company_party", ["companyId", "partyId"])
export class PaymentEntry extends DocumentHeader {
	// When the bank cleared it: set by bank reconciliation (fully matched) or by hand (Bank Clearance).
	@Column({ type: "date", nullable: true })
	clearanceDate!: string | null;

	@Column()
	paymentType!: string;

	@Column({ type: "date" })
	postingDate!: string;

	@Column({ type: "varchar", nullable: true }) partyType!: string | null;
	@Column(linkId) partyId!: string | null;

	@Column({ type: "uuid" })
	paidFromId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "paidFromId" })
	paidFrom?: Account;

	@Column({ type: "uuid" })
	paidToId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "paidToId" })
	paidTo?: Account;

	@Column(money) paidAmount!: Decimal;
	@Column({ type: "varchar", nullable: true }) referenceNo!: string | null;
	@Column({ type: "date", nullable: true }) referenceDate!: string | null;
	@Column(text) remarks!: string | null;
	@Column(money) totalAllocatedAmount!: Decimal;
	@Column(money) totalDeductions!: Decimal;
	@Column(money) unallocatedAmount!: Decimal;
}

@Entity("payment_entry_references")
@Index("IDX_payment_entry_references_company_parent", ["companyId", "parentId"])
@Index("IDX_payment_entry_references_company_reference", ["companyId", "referenceId"])
export class PaymentEntryReference extends Child {
	@ManyToOne(() => PaymentEntry, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PaymentEntry;

	@Column()
	referenceType!: string;

	@Column({ type: "uuid" })
	referenceId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "referenceId" })
	reference?: Document;

	// The reference's outstanding amount when the payment was saved.
	@Column(money) outstandingAmount!: Decimal;
	@Column(money) allocatedAmount!: Decimal;

	// The invoice's payment term this pays; blank settles its terms oldest due first.
	@Column({ type: "uuid", nullable: true })
	paymentTermId!: string | null;

	@ManyToOne(() => PaymentTerm, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "paymentTermId" })
	paymentTerm?: PaymentTerm;
}

@Entity("payment_entry_deductions")
@Index("IDX_payment_entry_deductions_company_parent", ["companyId", "parentId"])
export class PaymentEntryDeduction extends Child {
	@ManyToOne(() => PaymentEntry, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PaymentEntry;

	@Column({ type: "uuid" })
	accountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accountId" })
	account?: Account;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(money) amount!: Decimal;
}

@Entity("payment_reconciliations")
@Index("IDX_payment_reconciliations_company_party", ["companyId", "partyId"])
export class PaymentReconciliation extends DocumentHeader {
	@Column()
	partyType!: string;

	@Column({ type: "uuid" })
	partyId!: string;

	@Column({ type: "uuid" })
	accountId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accountId" })
	account?: Account;

	@Column({ type: "date" })
	postingDate!: string;
}

@Entity("payment_reconciliation_allocations")
@Index("IDX_payment_reconciliation_allocations_company_parent", ["companyId", "parentId"])
export class PaymentReconciliationAllocation extends Child {
	@ManyToOne(() => PaymentReconciliation, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: PaymentReconciliation;

	@Column()
	referenceType!: string;

	@Column({ type: "uuid" })
	referenceId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "referenceId" })
	reference?: Document;

	@Column()
	invoiceType!: string;

	@Column({ type: "uuid" })
	invoiceId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "invoiceId" })
	invoice?: Document;

	@Column(money) allocatedAmount!: Decimal;
}

@Entity("period_closing_vouchers")
@Index("IDX_period_closing_vouchers_company_end", ["companyId", "periodEndDate"])
export class PeriodClosingVoucher extends DocumentHeader {
	@Column({ type: "uuid" })
	fiscalYearId!: string;

	@ManyToOne(() => FiscalYear, restrict)
	@JoinColumn({ name: "fiscalYearId" })
	fiscalYear?: FiscalYear;

	@Column({ type: "date" })
	periodStartDate!: string;

	@Column({ type: "date" })
	periodEndDate!: string;

	@Column({ type: "uuid" })
	closingAccountHeadId!: string;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "closingAccountHeadId" })
	closingAccountHead?: Account;

	@Column(text) remarks!: string | null;
}

// A line of a bank statement, matched with the payment and journal entries that moved that money.
@Entity("bank_transactions")
@Index("IDX_bank_transactions_company_account_date", ["companyId", "bankAccountId", "date"])
export class BankTransaction extends DocumentHeader {
	@Column({ type: "date" })
	date!: string;

	@Column({ type: "uuid" })
	bankAccountId!: string;

	@ManyToOne(() => BankAccount, restrict)
	@JoinColumn({ name: "bankAccountId" })
	bankAccount?: BankAccount;

	@Column(money) deposit!: Decimal;
	@Column(money) withdrawal!: Decimal;

	@Column({ length: 3 })
	currency!: string;

	@Column({ type: "text", nullable: true })
	description!: string | null;

	@Column({ type: "varchar", nullable: true })
	referenceNumber!: string | null;

	@Column({ type: "varchar", nullable: true })
	transactionId!: string | null;

	@Column(money) allocatedAmount!: Decimal;
	@Column(money) unallocatedAmount!: Decimal;
}

@Entity("bank_transaction_payments")
@Index("IDX_bank_transaction_payments_company_parent", ["companyId", "parentId"])
@Index("IDX_bank_transaction_payments_company_voucher", ["companyId", "paymentEntryId"])
export class BankTransactionPayment extends Child {
	@ManyToOne(() => BankTransaction, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: BankTransaction;

	// Payment Entry or Journal Entry.
	@Column()
	paymentDocument!: string;

	@Column({ type: "uuid" })
	paymentEntryId!: string;

	@ManyToOne(() => Document, restrict)
	@JoinColumn({ name: "paymentEntryId" })
	paymentEntry?: Document;

	@Column(money) allocatedAmount!: Decimal;
}
