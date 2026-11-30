import { checkTermAllocations, settledSchedule } from "../transactions/payment-schedule";
import { Injectable } from "@nestjs/common";
import { accountsSchemas, type AccountsDoctype, type PartyType } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { PurchaseInvoice } from "../buying/entities/buying.entity";
import { Company } from "../company/entities/company.entity";
import { DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { closedUntil } from "../platform/gl-ledger.service";
import { PartyLedgerService } from "../platform/party-ledger.service";
import { SalesInvoice } from "../selling/entities/selling.entity";
import {
	Account,
	CostCenter,
	Customer,
	FiscalYear,
	Project,
	Supplier,
} from "../setup/entities/masters.entity";
import { LedgerChecksService } from "../setup/ledger-checks.service";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	Row,
	today,
	writeDocument,
	ZERO,
} from "../transactions/document-tables";
import {
	PaymentEntry,
	PaymentEntryDeduction,
	PaymentEntryReference,
	PaymentReconciliation,
	PaymentReconciliationAllocation,
	PeriodClosingVoucher,
} from "./entities/accounts.entity";
import { JOURNAL_TABLES } from "./journal-tables";

const invalid = (message: string) => new BusinessRuleException(message);

export const ACCOUNTS_TABLES: Record<AccountsDoctype, DoctypeTables> = {
	"Journal Entry": JOURNAL_TABLES,
	"Payment Entry": {
		header: PaymentEntry,
		children: { references: PaymentEntryReference, deductions: PaymentEntryDeduction },
		series: "ACC-PAY",
	},
	"Payment Reconciliation": {
		header: PaymentReconciliation,
		children: { allocations: PaymentReconciliationAllocation },
		series: "ACC-PREC",
	},
	"Period Closing Voucher": { header: PeriodClosingVoucher, children: {}, series: "ACC-PCV" },
};

// A customer is owed on a Receivable account, a supplier on a Payable one; GL rows name them in their own column.
export const PARTIES = {
	Customer: { entity: Customer, accountType: "Receivable", glField: "customerId" },
	Supplier: { entity: Supplier, accountType: "Payable", glField: "supplierId" },
} as const;

// A party, its account and the GL fields naming it on a party row.
export interface PartyAccount {
	partyType: PartyType;
	partyId: string;
	accountId: string;
}
export const partyGl = (party: Row) =>
	party.partyType === "Customer" ? { customerId: party.partyId } : { supplierId: party.partyId };

// One allocation against a voucher: the change it makes to the voucher's outstanding amount (party-ledger sign).
export interface Allocated {
	label: string;
	type: string;
	id: string;
	effect: Decimal;
}

// Journal entries, payment entries, payment reconciliations and period closing vouchers: validation, storage in
// typed tables, statuses and the payment made from an invoice. Posting is in AccountsPostingService.
@Injectable()
export class AccountsDocumentsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly ledger: PartyLedgerService,
		private readonly checks: LedgerChecksService,
	) {}

	store(doctype: AccountsDoctype): DocumentStore {
		const tables = ACCOUNTS_TABLES[doctype];
		return {
			save: (m, doc, body) => this.save(m, doctype, doc, body),
			load: async (m, doc) => {
				const header = await m.findOne(tables.header, { where: { id: doc.id } });
				if (!header) return null;
				const { children } = await documentRows(m, doctype, tables, doc.id);
				return { ...bodyOf(header, children), status: this.status(doc.docstatus) };
			},
			copy: (m, from, to) => copyDocument(m, doctype, tables, from, to),
		};
	}

	status(docstatus: number) {
		return docstatus === 2 ? "Cancelled" : docstatus === 1 ? "Submitted" : "Draft";
	}

	async summaries(doctype: AccountsDoctype, docs: Document[]): Promise<Row[]> {
		const m = this.dataSource.manager;
		const ids = docs.map((doc) => doc.id);
		const headers: Row[] = ids.length
			? await m.find(ACCOUNTS_TABLES[doctype].header, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		const partyIds = headers.map((row) => row.partyId).filter(Boolean);
		const names = new Map<string, string>();
		if (partyIds.length) {
			for (const entity of [Customer, Supplier]) {
				for (const row of await m.find(entity, { where: { id: In(partyIds) } })) names.set(row.id, row.name);
			}
		}
		return docs.map((doc) => {
			const header = byId.get(doc.id);
			return {
				...doc,
				status: this.status(doc.docstatus),
				postingDate: header?.postingDate ?? header?.periodEndDate ?? null,
				voucherType: header?.voucherType ?? header?.paymentType ?? null,
				party: header?.partyId ? names.get(header.partyId) : null,
				amount: header?.totalDebit ?? header?.paidAmount ?? null,
			};
		});
	}

	private async save(m: EntityManager, doctype: AccountsDoctype, doc: Document, body: unknown) {
		const parsed = accountsSchemas[doctype].safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const tables = ACCOUNTS_TABLES[doctype];
		const write = (header: Row, children: Record<string, Row[]> = {}) =>
			writeDocument(m, tables, doc, header, children);
		if (doctype === "Journal Entry") {
			const { header, lines } = await this.journal(m, company, doc, parsed.data as Row);
			return write(header, { lines });
		}
		if (doctype === "Payment Entry") {
			const { header, references, deductions } = await this.payment(m, company, doc, parsed.data as Row);
			return write(header, { references, deductions });
		}
		if (doctype === "Payment Reconciliation") {
			const { header, allocations } = await this.reconciliation(m, company, parsed.data as Row);
			return write(header, { allocations });
		}
		return write(await this.closing(m, company, parsed.data as Row));
	}

	// Journal Entry

	async journal(m: EntityManager, company: Company, doc: Document, input: Row) {
		if (input.currency && input.currency !== company.currency) {
			throw invalid(`Journal Entry currency must be the company currency ${company.currency}`);
		}
		await this.checks.fiscalYear(m, company.id, input.postingDate);
		const isOpening = input.voucherType === "Opening Entry";
		if (isOpening && (await closedUntil(m, company.id))) {
			throw invalid("Opening Entry can not be created after Period Closing Voucher is created.");
		}
		if (input.voucherType === "Bank Entry" && (!input.chequeNo || !input.chequeDate)) {
			throw invalid("Reference No & Reference Date is required for Bank Entry");
		}
		if (input.chequeDate && !input.chequeNo)
			throw invalid("Reference No is mandatory if you entered Reference Date");

		const lines: Row[] = [];
		let totalDebit = ZERO;
		let totalCredit = ZERO;
		for (const [index, row] of (input.lines as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const debit = dec(row.debit);
			const credit = dec(row.credit);
			if (debit.isZero() && credit.isZero())
				throw invalid(`${label}: Both Debit and Credit values cannot be zero`);
			if (!debit.isZero() && !credit.isZero())
				throw invalid("You cannot credit and debit same account at the same time");
			const account = await this.ledgerAccount(m, company, row.accountId, label);
			if (isOpening && account.reportType === "Profit and Loss") {
				throw invalid(`Profit and Loss type account ${account.name} not allowed in Opening Entry`);
			}
			const costCenterId = await this.costCenter(m, company, account, row.costCenterId, label);
			const isParty = account.accountType === "Receivable" || account.accountType === "Payable";
			if (isParty && !row.partyId) {
				throw invalid(
					`${label}: Party Type and Party is required for Receivable / Payable account ${account.name}`,
				);
			}
			if (!isParty && row.partyId) {
				throw invalid(
					`${label}: Party Type and Party is only applicable against Receivable / Payable account`,
				);
			}
			let partyType: PartyType | null = null;
			if (isParty) {
				partyType = row.partyType ?? (account.accountType === "Receivable" ? "Customer" : "Supplier");
				if (PARTIES[partyType!].accountType !== account.accountType) {
					throw invalid(
						`${label}: Account ${account.name} and Party Type ${partyType} have different account types`,
					);
				}
				await this.party(m, company, partyType!, row.partyId, label);
			}
			if (row.referenceId) {
				if (!row.partyId || !row.referenceType) throw invalid(`${label}: a reference needs a party`);
				if (row.referenceId === doc.id) {
					throw invalid("You can not enter current voucher in 'Against Journal Entry' column");
				}
			}
			lines.push({
				accountId: account.id,
				costCenterId,
				partyType,
				partyId: isParty ? row.partyId : null,
				debit,
				credit,
				referenceType: row.referenceId ? row.referenceType : null,
				referenceId: row.referenceId || null,
				projectId: await this.project(m, company, row.projectId, label),
			});
			totalDebit = totalDebit.plus(debit);
			totalCredit = totalCredit.plus(credit);
		}
		if (!totalDebit.equals(totalCredit)) {
			throw invalid(
				`Total Debit must be equal to Total Credit. The difference is ${totalDebit.minus(totalCredit).toFixed(2)}`,
			);
		}
		await this.journalAllocations(m, company, lines, false);
		return {
			header: {
				postingDate: input.postingDate,
				voucherType: input.voucherType,
				chequeNo: input.chequeNo,
				chequeDate: input.chequeDate,
				userRemark: input.userRemark,
				isOpening,
				totalDebit,
				totalCredit,
			},
			lines,
		};
	}

	// A journal entry's references, grouped by the voucher they point at (rows against one voucher add up). Each row
	// changes the voucher's outstanding amount by its party-ledger amount: debit − credit for a customer.
	async journalAllocations(m: EntityManager, company: Company, lines: Row[], lock: boolean) {
		const groups = new Map<string, { line: Row; rows: Allocated[] }>();
		for (const [index, line] of lines.entries()) {
			if (!line.referenceId) continue;
			const amount = dec(line.debit).minus(line.credit);
			const row = {
				label: `Row #${index + 1}`,
				type: line.referenceType,
				id: line.referenceId,
				effect: line.partyType === "Customer" ? amount : amount.neg(),
			};
			const group = groups.get(line.referenceId);
			if (group) group.rows.push(row);
			else groups.set(line.referenceId, { line, rows: [row] });
		}
		for (const { line, rows } of groups.values()) {
			const customer = line.partyType === "Customer";
			await this.allocate(
				m,
				company,
				{ partyType: line.partyType, partyId: line.partyId, accountId: line.accountId },
				rows,
				lock,
				(ref, outstanding) =>
					ref.type === "Journal Entry"
						? `Against Journal Entry ${ref.name} does not have any unmatched ${dec(line.debit).gt(0) ? "credit" : "debit"} entry`
						: `${rows[0].label}: For ${ref.type}, you can select reference document only if account gets ${
								customer === outstanding.gt(0) ? "credited" : "debited"
							}`,
			);
		}
	}

	// Payment Entry

	async payment(m: EntityManager, company: Company, doc: Document, input: Row) {
		await this.checks.fiscalYear(m, company.id, input.postingDate);
		const paidAmount = dec(input.paidAmount);
		if (!paidAmount.gt(0)) throw invalid("Paid Amount must be greater than zero");
		const cashOrBank = async (id: string | null, what: string) => {
			const account = await this.ledgerAccount(
				m,
				company,
				id ?? company.defaultBankAccountId ?? company.defaultCashAccountId,
				what,
			);
			if (account.accountType !== "Bank" && account.accountType !== "Cash") {
				throw invalid(`${what}: ${account.name} must be a Bank or Cash account`);
			}
			return account;
		};

		if (input.paymentType === "Internal Transfer") {
			if (input.partyId || input.references.length)
				throw invalid("An Internal Transfer has no party or references");
			if (!input.paidFromId || !input.paidToId) throw invalid("Choose the accounts to transfer from and to");
			const from = await cashOrBank(input.paidFromId, "Paid From");
			const to = await cashOrBank(input.paidToId, "Paid To");
			if (from.id === to.id) throw invalid("Source and target account cannot be the same");
			return {
				header: this.paymentHeader(
					input,
					{ paidFromId: from.id, paidToId: to.id, paidAmount },
					ZERO,
					ZERO,
					ZERO,
				),
				references: [],
				deductions: [],
			};
		}

		if (!input.partyType) throw invalid("Party Type is mandatory");
		if (!input.partyId) throw invalid("Party is mandatory");
		const party = await this.party(m, company, input.partyType, input.partyId, "Party");
		const receive = input.paymentType === "Receive";
		if (!receive && input.partyType === "Supplier") assertNotOnHoldForPayments(party as Supplier);
		const partyAccount = await this.partyAccount(m, company, input.partyType, party);
		const bank = await cashOrBank(
			receive ? input.paidToId : input.paidFromId,
			receive ? "Paid To" : "Paid From",
		);

		const deductions: Row[] = [];
		for (const [index, row] of (input.deductions as Row[]).entries()) {
			const label = `Deductions row ${index + 1}`;
			const amount = dec(row.amount);
			if (amount.isZero()) throw invalid(`${label}: enter an amount`);
			const account = await this.ledgerAccount(m, company, row.accountId, label);
			deductions.push({
				accountId: account.id,
				costCenterId: await this.costCenter(m, company, account, row.costCenterId, label),
				amount,
			});
		}
		const totalDeductions = deductions.reduce((sum, row) => sum.plus(row.amount), ZERO);
		const partyAmount = receive ? paidAmount.plus(totalDeductions) : paidAmount.minus(totalDeductions);
		if (!partyAmount.gt(0)) throw invalid("Deductions cannot exceed the paid amount");

		const seen = new Set<string>();
		for (const [index, row] of (input.references as Row[]).entries()) {
			const key = `${row.referenceId}|${row.paymentTermId ?? ""}`;
			if (seen.has(key)) {
				const ref = await m.findOneBy(Document, { companyId: company.id, id: row.referenceId });
				throw invalid(
					`Row #${index + 1}: Duplicate entry in References ${row.referenceType} ${ref?.name ?? ""}`,
				);
			}
			seen.add(key);
			if (!dec(row.allocatedAmount).gt(0))
				throw invalid(`Row #${index + 1}: Allocated Amount must be greater than zero`);
		}
		const outstanding = await this.paymentAllocations(m, company, input, partyAccount.id, false);
		const references = (input.references as Row[]).map((row) => ({
			referenceType: row.referenceType,
			referenceId: row.referenceId,
			allocatedAmount: dec(row.allocatedAmount),
			outstandingAmount: outstanding.get(row.referenceId) ?? ZERO,
			paymentTermId: row.paymentTermId ?? null,
		}));
		const totalAllocated = references.reduce((sum, row) => sum.plus(row.allocatedAmount), ZERO);
		if (totalAllocated.gt(partyAmount)) {
			throw invalid(
				`Total Allocated Amount ${totalAllocated.toFixed(2)} cannot be greater than the paid amount ${partyAmount.toFixed(2)}`,
			);
		}
		const accounts = receive
			? { paidFromId: partyAccount.id, paidToId: bank.id, paidAmount }
			: { paidFromId: bank.id, paidToId: partyAccount.id, paidAmount };
		return {
			header: this.paymentHeader(
				input,
				accounts,
				totalAllocated,
				totalDeductions,
				partyAmount.minus(totalAllocated),
			),
			references,
			deductions,
		};
	}

	private paymentHeader(
		input: Row,
		accounts: Row,
		totalAllocated: Decimal,
		totalDeductions: Decimal,
		unallocated: Decimal,
	) {
		return {
			paymentType: input.paymentType,
			postingDate: input.postingDate,
			partyType: input.partyType ?? null,
			partyId: input.partyId ?? null,
			...accounts,
			referenceNo: input.referenceNo,
			referenceDate: input.referenceDate,
			remarks: input.remarks,
			totalAllocatedAmount: totalAllocated,
			totalDeductions,
			unallocatedAmount: unallocated,
		};
	}

	// A payment's references: receiving from a customer or paying a supplier settles what is owed (positive
	// outstanding); paying a customer or receiving from a supplier refunds a credit (negative).
	async paymentAllocations(m: EntityManager, company: Company, input: Row, accountId: string, lock: boolean) {
		const receive = input.paymentType === "Receive";
		const settles = receive === (input.partyType === "Customer");
		if (settles) await checkTermAllocations(m, input.references as Row[]);
		return this.allocate(
			m,
			company,
			{ partyType: input.partyType, partyId: input.partyId, accountId },
			(input.references as Row[]).map((row, index) => ({
				label: `Row #${index + 1}`,
				type: row.referenceType,
				id: row.referenceId,
				effect: settles ? dec(row.allocatedAmount).neg() : dec(row.allocatedAmount),
			})),
			lock,
			(ref, outstanding) =>
				settles
					? input.partyType === "Customer"
						? "Cannot receive from customer against negative outstanding"
						: `Cannot pay supplier against negative outstanding of ${ref.type} ${ref.name}`
					: `${ref.type} ${ref.name} has no negative outstanding to refund (outstanding ${outstanding.toFixed(2)})`,
		);
	}

	// Payment Reconciliation

	async reconciliation(m: EntityManager, company: Company, input: Row) {
		const party = await this.party(m, company, input.partyType, input.partyId, "Party");
		const account = input.accountId
			? await this.ledgerAccount(m, company, input.accountId, "Account")
			: await this.partyAccount(m, company, input.partyType, party);
		if (account.accountType !== PARTIES[input.partyType as PartyType].accountType) {
			throw invalid(
				`Account ${account.name} must be a ${PARTIES[input.partyType as PartyType].accountType} account`,
			);
		}
		const allocations = (input.allocations as Row[]).map((row) => ({
			...row,
			allocatedAmount: dec(row.allocatedAmount),
		}));
		await this.reconciliationAllocations(m, company, { ...input, accountId: account.id }, allocations, false);
		return {
			header: {
				partyType: input.partyType,
				partyId: party.id,
				accountId: account.id,
				postingDate: input.postingDate,
			},
			allocations,
		};
	}

	// A payment side gives back what it paid ahead (its negative outstanding rises towards zero); the invoice side's
	// outstanding falls by the same amount.
	async reconciliationAllocations(
		m: EntityManager,
		company: Company,
		header: Row,
		allocations: Row[],
		lock: boolean,
	) {
		const rows: Allocated[] = [];
		for (const [index, row] of allocations.entries()) {
			const label = `Row #${index + 1}`;
			if (!dec(row.allocatedAmount).gt(0))
				throw invalid(`${label}: Allocated Amount must be greater than zero`);
			if (row.referenceId === row.invoiceId)
				throw invalid(`${label}: a voucher cannot be reconciled against itself`);
			rows.push({ label, type: row.referenceType, id: row.referenceId, effect: dec(row.allocatedAmount) });
			rows.push({ label, type: row.invoiceType, id: row.invoiceId, effect: dec(row.allocatedAmount).neg() });
		}
		await this.allocate(
			m,
			company,
			{ partyType: header.partyType, partyId: header.partyId, accountId: header.accountId },
			rows,
			lock,
			(ref, _outstanding, effect) =>
				effect.gt(0)
					? `${ref.type} ${ref.name} has nothing paid ahead to allocate`
					: `${ref.type} ${ref.name} has no outstanding amount to receive an allocation`,
		);
	}

	// Period Closing Voucher

	async closing(m: EntityManager, company: Company, input: Row) {
		const year = await m.findOneBy(FiscalYear, { companyId: company.id, id: input.fiscalYearId });
		if (!year) throw invalid("Fiscal Year does not exist");
		const periodStartDate = await this.closingStart(m, company.id, year);
		const periodEndDate: string = input.periodEndDate ?? year.endDate;
		if (periodEndDate > year.endDate)
			throw invalid("Period End Date cannot be greater than Fiscal Year End Date");
		if (periodStartDate > periodEndDate)
			throw invalid("Period Start Date cannot be greater than Period End Date");
		const account = await this.ledgerAccount(m, company, input.closingAccountHeadId, "Closing Account");
		if (account.rootType !== "Liability" && account.rootType !== "Equity") {
			throw invalid(`Closing Account ${account.name} must be of type Liability / Equity`);
		}
		return {
			fiscalYearId: year.id,
			periodStartDate,
			periodEndDate,
			closingAccountHeadId: account.id,
			remarks: input.remarks,
		};
	}

	// The day after the fiscal year's last closed period, else the year's start.
	async closingStart(m: EntityManager, companyId: string, year: FiscalYear): Promise<string> {
		const [row] = await m.query(
			`SELECT (MAX(p."periodEndDate") + 1)::text AS start FROM period_closing_vouchers p
			 JOIN documents d ON d.id = p.id AND d.docstatus = 1
			 WHERE p."companyId" = $1 AND p."fiscalYearId" = $2`,
			[companyId, year.id],
		);
		return row?.start ?? year.startDate;
	}

	// Payment Entry from a submitted invoice: its outstanding amount, received (or, for a credit or debit note,
	// refunded) on the company's bank or cash account.
	async paymentFromInvoice(m: EntityManager, source: Document): Promise<{ body: Row }> {
		if (source.docstatus !== 1) throw invalid(`${source.doctype} ${source.name} must be submitted`);
		const isSale = source.doctype === "Sales Invoice";
		const header = isSale
			? await m.findOneByOrFail(SalesInvoice, { id: source.id })
			: await m.findOneByOrFail(PurchaseInvoice, { id: source.id });
		const partyId = isSale ? (header as SalesInvoice).customerId : (header as PurchaseInvoice).supplierId;
		const accountId = isSale ? (header as SalesInvoice).debitToId : (header as PurchaseInvoice).creditToId;
		const outstanding = await this.ledger.outstanding(
			m,
			source.companyId,
			{ type: source.doctype, name: source.name },
			{ partyId, accountId },
		);
		if (outstanding.isZero()) throw invalid(`${source.doctype} ${source.name} has already been fully paid.`);
		const settles = outstanding.gt(0);
		// A template that allocates by payment terms gets one reference per term still owed, oldest due first.
		const [template] = settles
			? await m.query(
					`SELECT t."allocatePaymentBasedOnPaymentTerms" AS split FROM payment_terms_templates t WHERE t.id = $1`,
					[header.paymentTermsTemplateId],
				)
			: [];
		const terms = template?.split
			? (await settledSchedule(m, source.doctype, source.id))
					.filter((row) => row.paymentTermId && row.outstanding.gt(0))
					.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
			: [];
		return {
			body: {
				paymentType: settles === isSale ? "Receive" : "Pay",
				postingDate: today(),
				partyType: isSale ? "Customer" : "Supplier",
				partyId,
				paidAmount: outstanding.abs().toString(),
				references: terms.length
					? terms.map((row) => ({
							referenceType: source.doctype,
							referenceId: source.id,
							allocatedAmount: row.outstanding.toString(),
							paymentTermId: row.paymentTermId,
						}))
					: [
							{
								referenceType: source.doctype,
								referenceId: source.id,
								allocatedAmount: outstanding.abs().toString(),
							},
						],
				deductions: [],
			},
		};
	}

	// Shared checks

	// A row's project: of the company and not cancelled.
	private async project(m: EntityManager, company: Company, id: string | null, label: string) {
		if (!id) return null;
		const project = await m.findOneBy(Project, { companyId: company.id, id });
		if (!project) throw invalid(`${label}: Project does not exist`);
		if (project.status === "Cancelled") throw invalid(`${label}: Project ${project.name} is cancelled`);
		return project.id;
	}

	// Every allocation of a voucher against others, checked together: each reference is a submitted voucher of the
	// party and account, and what is allocated to it brings its outstanding amount towards zero without passing it.
	// Returns each reference's outstanding amount before the allocation.
	async allocate(
		m: EntityManager,
		company: Company,
		party: { partyType: string; partyId: string; accountId: string },
		rows: Allocated[],
		lock: boolean,
		wrongSide: (ref: { type: string; name: string }, outstanding: Decimal, effect: Decimal) => string,
	): Promise<Map<string, Decimal>> {
		const byRef = new Map<string, { first: Allocated; effect: Decimal }>();
		for (const row of rows) {
			const seen = byRef.get(row.id);
			if (seen) seen.effect = seen.effect.plus(row.effect);
			else byRef.set(row.id, { first: row, effect: row.effect });
		}
		const out = new Map<string, Decimal>();
		for (const [id, { first, effect }] of byRef) {
			const doc = await m.findOne(Document, {
				where: { companyId: company.id, id, doctype: first.type },
				...(lock ? { lock: { mode: "pessimistic_write" as const } } : {}),
			});
			if (!doc) throw invalid(`${first.label}: ${first.type} does not exist`);
			if (doc.docstatus !== 1) throw invalid(`${first.type} ${doc.name} must be submitted`);
			await this.assertSameParty(m, doc, party);
			const ref = { type: doc.doctype, name: doc.name };
			const outstanding = await this.ledger.outstanding(m, company.id, ref, party);
			if (outstanding.isZero()) {
				throw invalid(
					doc.doctype === "Journal Entry" || effect.gt(0)
						? wrongSide(ref, outstanding, effect)
						: `${doc.doctype} ${doc.name} has already been fully paid.`,
				);
			}
			if (outstanding.gt(0) === effect.gt(0)) throw invalid(wrongSide(ref, outstanding, effect));
			if (effect.abs().gt(outstanding.abs())) {
				throw invalid(`${first.label}: Allocated Amount cannot be greater than outstanding amount.`);
			}
			out.set(id, outstanding);
		}
		return out;
	}

	// An invoice belongs to one customer or supplier and their account; a journal entry must have a row of them.
	private async assertSameParty(
		m: EntityManager,
		doc: Document,
		party: { partyType: string; partyId: string; accountId: string },
	) {
		let own: { partyType: string; partyId: string; accountId: string } | null = null;
		if (doc.doctype === "Sales Invoice") {
			const invoice = await m.findOneByOrFail(SalesInvoice, { id: doc.id });
			own = { partyType: "Customer", partyId: invoice.customerId, accountId: invoice.debitToId };
		} else if (doc.doctype === "Purchase Invoice") {
			const invoice = await m.findOneByOrFail(PurchaseInvoice, { id: doc.id });
			own = { partyType: "Supplier", partyId: invoice.supplierId, accountId: invoice.creditToId };
		}
		if (own) {
			if (own.partyType !== party.partyType || own.partyId !== party.partyId) {
				throw invalid(`${doc.doctype} ${doc.name} belongs to another ${own.partyType.toLowerCase()}`);
			}
			if (own.accountId !== party.accountId) {
				const [theirs, ours] = await Promise.all([
					m.findOneByOrFail(Account, { id: own.accountId }),
					m.findOneByOrFail(Account, { id: party.accountId }),
				]);
				throw invalid(
					`${doc.doctype} ${doc.name} is associated with ${theirs.name}, but Party Account is ${ours.name}`,
				);
			}
		}
		// A payment or journal entry has no single party: its outstanding amount for this party and account decides.
	}

	async party(
		m: EntityManager,
		company: Company,
		partyType: PartyType,
		partyId: string,
		label: string,
	): Promise<Customer | Supplier> {
		const party = await m.findOneBy(PARTIES[partyType].entity, { companyId: company.id, id: partyId });
		if (!party) throw invalid(`${label}: ${partyType} does not exist`);
		if (party.disabled) throw invalid(`${partyType} ${party.name} is disabled`);
		return party;
	}

	// The customer's receivable or the supplier's payable account, else the company's.
	async partyAccount(m: EntityManager, company: Company, partyType: PartyType, party: Customer | Supplier) {
		const id =
			partyType === "Customer"
				? ((party as Customer).receivableAccountId ?? company.defaultReceivableAccountId)
				: ((party as Supplier).payableAccountId ?? company.defaultPayableAccountId);
		const account = await this.ledgerAccount(m, company, id, `${partyType} account`);
		if (account.accountType !== PARTIES[partyType].accountType) {
			throw invalid(`${account.name} must be an account of type ${PARTIES[partyType].accountType}`);
		}
		return account;
	}

	// An enabled ledger of the company, in its currency.
	async ledgerAccount(m: EntityManager, company: Company, id: string | null, label: string) {
		const account = id ? await m.findOneBy(Account, { companyId: company.id, id }) : null;
		if (!account) throw invalid(`${label}: Account does not exist`);
		if (account.isGroup)
			throw invalid(`Account ${account.name} is a Group Account and cannot be used in transactions`);
		if (account.disabled) throw invalid(`Account ${account.name} is disabled`);
		if (account.currency !== company.currency) {
			throw invalid(`Account ${account.name} must be in the company currency ${company.currency}`);
		}
		return account;
	}

	// Income and expense rows take the company's cost center when they have none.
	async costCenter(m: EntityManager, company: Company, account: Account, id: string | null, label: string) {
		const costCenterId = id || (account.reportType === "Profit and Loss" ? company.costCenterId : null);
		if (!costCenterId) {
			if (account.reportType === "Profit and Loss")
				throw invalid(`Cost Center is required for 'Profit and Loss' account ${account.name}`);
			return null;
		}
		const center = await m.findOneBy(CostCenter, { companyId: company.id, id: costCenterId });
		if (!center) throw invalid(`${label}: Cost Center does not exist`);
		if (center.isGroup)
			throw invalid(`Cost Center ${center.name} is a group and cannot be used in transactions`);
		if (center.disabled) throw invalid(`Cost Center ${center.name} is disabled`);
		return center.id;
	}
}

// ERPNext's hold types: All and Payments stop payments to the supplier, until the release date.
export function assertNotOnHoldForPayments(supplier: Supplier) {
	const held = supplier.holdType === "All" || supplier.holdType === "Payments";
	if (supplier.onHold && held && (!supplier.releaseDate || supplier.releaseDate > today())) {
		throw invalid(
			`Supplier ${supplier.name} is on hold${supplier.releaseDate ? ` until ${supplier.releaseDate}` : ""}`,
		);
	}
}
