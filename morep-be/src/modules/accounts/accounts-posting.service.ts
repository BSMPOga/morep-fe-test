import { BankingService } from "./banking.service";
import { Injectable } from "@nestjs/common";
import type { AccountsDoctype } from "../../shared";
import { EntityManager, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { AssetsPostingService } from "../assets/assets-posting.service";
import { Company } from "../company/entities/company.entity";
import { DocumentHandler } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { GlLedgerService } from "../platform/gl-ledger.service";
import { PartyLedgerService, VoucherRef } from "../platform/party-ledger.service";
import { Account, FiscalYear, Supplier } from "../setup/entities/masters.entity";
import { LedgerChecksService } from "../setup/ledger-checks.service";
import { GlLines } from "../transactions/gl-lines";
import { dec, documentRows, Row, ZERO } from "../transactions/document-tables";
import {
	AccountsDocumentsService,
	ACCOUNTS_TABLES,
	assertNotOnHoldForPayments,
	partyGl,
} from "./accounts-documents.service";

const invalid = (message: string) => new BusinessRuleException(message);

// What submitting and cancelling the accounts documents post: journal and payment GL (party rows against the
// vouchers they settle), reconciliation allocations (no GL) and the closing of a period.
@Injectable()
export class AccountsPostingService {
	constructor(
		private readonly banking: BankingService,
		private readonly gl: GlLedgerService,
		private readonly ledger: PartyLedgerService,
		private readonly documents: AccountsDocumentsService,
		private readonly assets: AssetsPostingService,
		private readonly checks: LedgerChecksService,
	) {}

	handler(doctype: AccountsDoctype): DocumentHandler {
		const self = (doc: Document): VoucherRef => ({ type: doc.doctype, name: doc.name });
		switch (doctype) {
			case "Journal Entry":
				return {
					onSubmit: (m, doc) => this.postJournal(m, doc),
					onCancel: async (m, doc) => {
						await this.ledger.assertNotAllocated(m, doc.companyId, self(doc));
						await this.banking.assertNotReconciled(m, doc);
						await this.assets.journalCancelled(m, doc);
						await this.gl.reverse(doc.companyId, doc.name, m);
						await this.refreshReferences(m, doc, "lines");
					},
				};
			case "Payment Entry":
				return {
					onSubmit: (m, doc) => this.postPayment(m, doc),
					onCancel: async (m, doc) => {
						await this.ledger.assertNotAllocated(m, doc.companyId, self(doc));
						await this.banking.assertNotReconciled(m, doc);
						await this.gl.reverse(doc.companyId, doc.name, m);
						await this.refreshReferences(m, doc, "references");
					},
				};
			case "Payment Reconciliation":
				return {
					onSubmit: async (m, doc) => {
						const { header, children } = await documentRows(m, doctype, ACCOUNTS_TABLES[doctype], doc.id);
						if (!children.allocations.length) throw invalid("Allocate at least one payment");
						const company = await m.findOneByOrFail(Company, { id: doc.companyId });
						await this.documents.reconciliationAllocations(m, company, header, children.allocations, true);
						// The allocations count once the reconciliation is submitted.
						await m.update(Document, { id: doc.id }, { docstatus: 1 });
						await this.refreshReferences(m, doc, "allocations");
					},
					onCancel: async (m, doc) => {
						await m.update(Document, { id: doc.id }, { docstatus: 2 });
						await this.refreshReferences(m, doc, "allocations");
					},
				};
			case "Period Closing Voucher":
				return {
					onSubmit: (m, doc) => this.closePeriod(m, doc),
					onCancel: async (m, doc) => {
						const header = await m.findOneByOrFail(ACCOUNTS_TABLES[doctype].header, { id: doc.id });
						const later = await this.laterClosing(m, doc.companyId, header.periodEndDate);
						if (later) {
							throw invalid(
								`You cannot cancel this document because another Period Closing Entry ${later} exists after ${header.periodEndDate}`,
							);
						}
						await this.gl.reverse(doc.companyId, doc.name, m);
					},
				};
		}
	}

	private async postJournal(m: EntityManager, doc: Document) {
		const { header, children } = await documentRows(
			m,
			"Journal Entry",
			ACCOUNTS_TABLES["Journal Entry"],
			doc.id,
		);
		if (header.voucherType === "Depreciation Entry") {
			throw invalid("Depreciation Entries are posted by assets and cannot be submitted by hand");
		}
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.checks.fiscalYear(m, company.id, header.postingDate);
		await this.documents.journalAllocations(m, company, children.lines, true);
		const names = await this.names(
			m,
			children.lines.map((row) => row.referenceId),
		);
		const lines = new GlLines();
		for (const row of children.lines) {
			lines.add(
				row.accountId,
				dec(row.debit).minus(row.credit),
				row.costCenterId,
				row.partyId
					? {
							...partyGl(row),
							againstVoucherType: row.referenceType,
							againstVoucherNo: row.referenceId ? names.get(row.referenceId) : null,
							projectId: row.projectId,
						}
					: { projectId: row.projectId },
			);
		}
		await this.post(m, company, doc, header.postingDate, lines);
		await this.refreshReferences(m, doc, "lines");
	}

	private async postPayment(m: EntityManager, doc: Document) {
		const { header, children } = await documentRows(
			m,
			"Payment Entry",
			ACCOUNTS_TABLES["Payment Entry"],
			doc.id,
		);
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		await this.checks.fiscalYear(m, company.id, header.postingDate);
		const accounts = await m.find(Account, { where: { id: In([header.paidFromId, header.paidToId]) } });
		if (
			accounts.some((account) => account.accountType === "Bank") &&
			(!header.referenceNo || !header.referenceDate)
		) {
			throw invalid("Reference No and Reference Date is mandatory for Bank transaction");
		}
		const paid = dec(header.paidAmount);
		const lines = new GlLines();
		if (header.paymentType === "Internal Transfer") {
			lines.add(header.paidToId, paid, null);
			lines.add(header.paidFromId, paid.neg(), null);
			return this.post(m, company, doc, header.postingDate, lines);
		}
		const receive = header.paymentType === "Receive";
		if (!receive && header.partyType === "Supplier") {
			assertNotOnHoldForPayments(await m.findOneByOrFail(Supplier, { id: header.partyId }));
		}
		const partyAccountId = receive ? header.paidFromId : header.paidToId;
		await this.documents.paymentAllocations(
			m,
			company,
			{ ...header, references: children.references },
			partyAccountId,
			true,
		);
		// The party is credited on a receipt and debited on a payment: by reference, and the rest against the payment.
		const side = receive ? -1 : 1;
		const names = await this.names(
			m,
			children.references.map((row) => row.referenceId),
		);
		for (const row of children.references) {
			lines.add(partyAccountId, dec(row.allocatedAmount).mul(side), null, {
				...partyGl(header),
				againstVoucherType: row.referenceType,
				againstVoucherNo: names.get(row.referenceId),
			});
		}
		lines.add(partyAccountId, dec(header.unallocatedAmount).mul(side), null, {
			...partyGl(header),
			againstVoucherType: "Payment Entry",
			againstVoucherNo: doc.name,
		});
		lines.add(receive ? header.paidToId : header.paidFromId, paid.mul(-side), null);
		for (const row of children.deductions) lines.add(row.accountId, dec(row.amount), row.costCenterId);
		await this.post(m, company, doc, header.postingDate, lines);
		await this.refreshReferences(m, doc, "references");
	}

	// Each Profit and Loss account's balance for the period (by cost center) is reversed into the closing account.
	private async closePeriod(m: EntityManager, doc: Document) {
		const header = await m.findOneByOrFail(ACCOUNTS_TABLES["Period Closing Voucher"].header, { id: doc.id });
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const year = await m.findOneByOrFail(FiscalYear, { id: header.fiscalYearId });
		const start = await this.documents.closingStart(m, company.id, year);
		if (start !== header.periodStartDate) throw invalid(`Period Start Date must be ${start}`);
		const later = await this.laterClosing(m, company.id, header.periodEndDate);
		if (later) {
			throw invalid(
				`You cannot create this document because another Period Closing Entry ${later} exists after ${header.periodEndDate}`,
			);
		}
		await this.assertPreviousYearClosed(m, company.id, year);
		const balances: { accountId: string; costCenterId: string | null; balance: string }[] = await m.query(
			`SELECT g."accountId", g."costCenterId", SUM(g.debit - g.credit)::text AS balance
			 FROM gl_entries g JOIN accounts a ON a.id = g."accountId"
			 WHERE g."companyId" = $1 AND a."reportType" = 'Profit and Loss' AND g."postingDate" BETWEEN $2 AND $3
			 GROUP BY g."accountId", g."costCenterId" HAVING SUM(g.debit - g.credit) <> 0`,
			[company.id, header.periodStartDate, header.periodEndDate],
		);
		const lines = new GlLines();
		let net = ZERO;
		for (const row of balances) {
			lines.add(row.accountId, dec(row.balance).neg(), row.costCenterId);
			net = net.plus(row.balance);
		}
		lines.add(header.closingAccountHeadId, net, null);
		await this.post(m, company, doc, header.periodEndDate, lines);
	}

	// The fiscal year before this one must be closed when it has GL entries.
	private async assertPreviousYearClosed(m: EntityManager, companyId: string, year: FiscalYear) {
		const [previous] = await m.query(
			`SELECT y.id, y."startDate"::text AS start, y."endDate"::text AS end FROM fiscal_years y
			 WHERE y."companyId" = $1 AND y."endDate" = $2::date - 1`,
			[companyId, year.startDate],
		);
		if (!previous) return;
		const [closed] = await m.query(
			`SELECT 1 FROM period_closing_vouchers p JOIN documents d ON d.id = p.id AND d.docstatus = 1
			 WHERE p."companyId" = $1 AND p."periodEndDate" BETWEEN $2 AND $3 LIMIT 1`,
			[companyId, previous.start, previous.end],
		);
		if (closed) return;
		const [entries] = await m.query(
			`SELECT 1 FROM gl_entries WHERE "companyId" = $1 AND "postingDate" BETWEEN $2 AND $3 LIMIT 1`,
			[companyId, previous.start, previous.end],
		);
		if (entries) throw invalid("Previous Year is not closed, please close it first");
	}

	private async laterClosing(m: EntityManager, companyId: string, end: string): Promise<string | null> {
		const [row] = await m.query(
			`SELECT d.name FROM period_closing_vouchers p JOIN documents d ON d.id = p.id AND d.docstatus = 1
			 WHERE p."companyId" = $1 AND p."periodEndDate" > $2 LIMIT 1`,
			[companyId, end],
		);
		return row?.name ?? null;
	}

	private async post(m: EntityManager, company: Company, doc: Document, postingDate: string, lines: GlLines) {
		const gl = await lines.toGl(m, company);
		if (!gl.length) return;
		await this.gl.post(
			{
				companyId: company.id,
				voucherNo: doc.name,
				voucherType: doc.doctype,
				postingDate,
				currency: company.currency,
				lines: gl,
			},
			m,
		);
	}

	private async names(m: EntityManager, ids: (string | null)[]) {
		const wanted = ids.filter((id): id is string => !!id);
		const docs = wanted.length ? await m.find(Document, { where: { id: In(wanted) } }) : [];
		return new Map(docs.map((doc) => [doc.id, doc.name]));
	}

	// The invoices a document allocates against get their stored outstanding amount from the ledger again.
	private async refreshReferences(
		m: EntityManager,
		doc: Document,
		table: "lines" | "references" | "allocations",
	) {
		const doctype = doc.doctype as AccountsDoctype;
		const { children } = await documentRows(m, doctype, ACCOUNTS_TABLES[doctype], doc.id);
		const ids = (children[table] as Row[]).flatMap((row) => [row.referenceId, row.invoiceId]).filter(Boolean);
		const docs = ids.length ? await m.find(Document, { where: { id: In(ids) } }) : [];
		await this.ledger.refresh(
			m,
			doc.companyId,
			docs.map((ref) => ({ type: ref.doctype, name: ref.name })),
		);
	}
}
