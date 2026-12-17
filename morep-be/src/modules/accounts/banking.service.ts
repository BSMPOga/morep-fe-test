import { Injectable, NotFoundException } from "@nestjs/common";
import {
	bankClearanceSchema,
	bankStatementImportSchema,
	bankTransactionSchema,
	parseCsv,
	reconcileSchema,
	unreconcileSchema,
	type BankVoucherType,
} from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { Company } from "../company/entities/company.entity";
import { AuditService } from "../platform/audit.service";
import {
	DocumentHandler,
	DocumentLifecycleService,
	DocumentStore,
} from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { BankAccount } from "../setup/entities/masters.entity";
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
import { BankTransaction, BankTransactionPayment } from "./entities/accounts.entity";

const invalid = (message: string) => new BusinessRuleException(message);
const money = (value: Decimal) => value.toFixed(2);

export const BANK_TRANSACTION_TABLES: DoctypeTables = {
	header: BankTransaction,
	children: { payments: BankTransactionPayment },
	series: "ACC-BTN",
};

const VOUCHER_TABLE: Record<BankVoucherType, string> = {
	"Payment Entry": "payment_entries",
	"Journal Entry": "journal_entries",
};

// Bank transactions and their reconciliation with payment and journal entries (ERPNext's bank_transaction.py,
// bank_reconciliation_tool.py and bank_clearance.py), the statement import and the Bank Reconciliation Statement.
// Matching posts nothing: it only records which vouchers the bank has cleared, and when.
@Injectable()
export class BankingService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly lifecycle: DocumentLifecycleService,
		private readonly audit: AuditService,
	) {}

	store(): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doc, body),
			load: (m, doc) => this.load(m, doc),
			copy: (m, from, to) =>
				copyDocument(m, "Bank Transaction", BANK_TRANSACTION_TABLES, from, to, {
					row: () => ({ allocatedAmount: ZERO }),
				}),
		};
	}

	handler(): DocumentHandler {
		return {
			// The matches made in the draft are allocated now, in order.
			onSubmit: async (m, doc) => {
				const { header, children } = await this.rows(m, doc, true);
				const typed = children.payments as BankTransactionPayment[];
				await m.delete(BankTransactionPayment, { parentId: doc.id });
				Object.assign(header, { allocatedAmount: ZERO, unallocatedAmount: this.total(header) });
				for (const row of typed)
					await this.match(m, doc, header, row.paymentDocument as BankVoucherType, row.paymentEntryId);
				await m.save(BankTransaction, header);
			},
			onCancel: async (m, doc) => {
				const { children } = await this.rows(m, doc);
				for (const row of children.payments as BankTransactionPayment[]) await this.unclear(m, row);
			},
		};
	}

	status(docstatus: number, header?: Row) {
		if (docstatus === 2) return "Cancelled";
		if (docstatus === 0) return "Pending";
		return dec(header?.unallocatedAmount).gt(0) ? "Unreconciled" : "Reconciled";
	}

	async summaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await this.dataSource.manager.find(BankTransaction, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => {
			const header = byId.get(doc.id);
			return {
				...doc,
				status: this.status(doc.docstatus, header),
				date: header?.date ?? null,
				deposit: header?.deposit ?? null,
				withdrawal: header?.withdrawal ?? null,
				unallocatedAmount: header?.unallocatedAmount ?? null,
			};
		});
	}

	async load(m: EntityManager, doc: Document): Promise<Row | null> {
		const header = await m.findOne(BankTransaction, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await this.rows(m, doc);
		const names = await this.names(
			m,
			(children.payments as Row[]).map((row) => row.paymentEntryId),
		);
		return {
			...bodyOf(header, {
				payments: (children.payments as Row[]).map((row) => ({
					...row,
					name: names.get(row.paymentEntryId),
				})),
			}),
			status: this.status(doc.docstatus, header),
		};
	}

	private rows(m: EntityManager, doc: Document, lock = false) {
		return documentRows(m, "Bank Transaction", BANK_TRANSACTION_TABLES, doc.id, lock).then(
			({ header, children }) => ({
				header: header as BankTransaction,
				children,
			}),
		);
	}

	private total(header: Row) {
		return dec(header.deposit).plus(dec(header.withdrawal));
	}

	private async names(m: EntityManager, ids: string[]) {
		const docs = ids.length ? await m.find(Document, { where: { id: In(ids) } }) : [];
		return new Map(docs.map((doc) => [doc.id, doc.name]));
	}

	private async save(m: EntityManager, doc: Document, body: unknown) {
		const parsed = bankTransactionSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const account = await this.bankAccount(m, company.id, input.bankAccountId);
		const deposit = dec(input.deposit);
		const withdrawal = dec(input.withdrawal);
		if (deposit.gt(0) === withdrawal.gt(0)) {
			throw invalid("A Bank Transaction is either a Deposit or a Withdrawal: enter one of them");
		}
		const seen = new Set<string>();
		for (const row of input.payments) {
			if (seen.has(row.paymentEntryId)) {
				const name = (await this.names(m, [row.paymentEntryId])).get(row.paymentEntryId) ?? "";
				throw invalid(`${row.paymentDocument} ${name} is allocated twice in this Bank Transaction`);
			}
			seen.add(row.paymentEntryId);
		}
		await writeDocument(
			m,
			BANK_TRANSACTION_TABLES,
			doc,
			{
				date: input.date,
				bankAccountId: account.id,
				deposit,
				withdrawal,
				currency: company.currency,
				description: input.description,
				referenceNumber: input.referenceNumber,
				transactionId: input.transactionId,
				allocatedAmount: ZERO,
				unallocatedAmount: deposit.plus(withdrawal),
			},
			{
				payments: input.payments.map((row) => ({
					paymentDocument: row.paymentDocument,
					paymentEntryId: row.paymentEntryId,
					allocatedAmount: ZERO,
				})),
			},
		);
	}

	private async bankAccount(m: EntityManager, companyId: string, id: string) {
		const account = await m.findOneBy(BankAccount, { companyId, id });
		if (!account) throw invalid("Bank Account does not exist");
		if (account.disabled) throw invalid(`Bank Account ${account.name} is disabled`);
		return account;
	}

	// What a voucher moved through the bank's ledger account (positive into it), and what bank transactions other
	// than this one have matched of it, with their latest date.
	private async voucherOnBank(m: EntityManager, voucher: Document, glAccountId: string, except: string) {
		const [moved] = await m.query(
			`SELECT COALESCE(SUM(debit - credit), 0)::text AS net FROM gl_entries
			 WHERE "companyId" = $1 AND "voucherType" = $2 AND "voucherNo" = $3 AND "accountId" = $4 AND NOT "isReversal"`,
			[voucher.companyId, voucher.doctype, voucher.name, glAccountId],
		);
		const [matched] = await m.query(
			`SELECT COALESCE(SUM(p."allocatedAmount"), 0)::text AS amount, MAX(t.date)::text AS "lastDate"
			 FROM bank_transaction_payments p JOIN documents d ON d.id = p."parentId" JOIN bank_transactions t ON t.id = d.id
			 WHERE p."paymentEntryId" = $1 AND d.docstatus = 1 AND d.id <> $2`,
			[voucher.id, except],
		);
		return {
			net: new Decimal(moved.net),
			matched: new Decimal(matched.amount),
			lastDate: matched.lastDate as string | null,
		};
	}

	// Matches one voucher with the transaction: it must move money through the transaction's bank account the same
	// way (a deposit into it, a withdrawal out of it); it takes what is left of the voucher, up to what is left of
	// the transaction. A voucher matched in full is cleared, on its latest transaction's date.
	private async match(
		m: EntityManager,
		doc: Document,
		header: BankTransaction,
		type: BankVoucherType,
		id: string,
	) {
		const voucher = await m.findOneBy(Document, { companyId: doc.companyId, id, doctype: type });
		if (!voucher) throw invalid(`${type} does not exist`);
		if (voucher.docstatus !== 1) throw invalid(`${type} ${voucher.name} must be submitted`);
		if (!header.unallocatedAmount.gt(0))
			throw invalid(`Bank Transaction ${doc.name} is already fully reconciled`);
		const exists = await m.existsBy(BankTransactionPayment, { parentId: doc.id, paymentEntryId: id });
		if (exists) throw invalid(`${type} ${voucher.name} is allocated twice in this Bank Transaction`);
		const bank = await m.findOneByOrFail(BankAccount, { id: header.bankAccountId });
		const { net, matched, lastDate } = await this.voucherOnBank(m, voucher, bank.accountId, doc.id);
		const deposit = header.deposit.gt(0);
		if (net.isZero() || net.gt(0) !== deposit) {
			throw invalid(
				`${type} ${voucher.name} does not ${deposit ? "deposit into" : "pay out of"} Bank Account ${bank.name}`,
			);
		}
		const left = net.abs().minus(matched);
		if (!left.gt(0)) throw invalid(`${type} ${voucher.name} is already reconciled`);
		const take = Decimal.min(left, header.unallocatedAmount);
		const last = await m.findOne(BankTransactionPayment, {
			where: { parentId: doc.id },
			order: { idx: "DESC" },
		});
		await m.insert(BankTransactionPayment, {
			companyId: doc.companyId,
			parentId: doc.id,
			idx: (last?.idx ?? 0) + 1,
			paymentDocument: type,
			paymentEntryId: id,
			allocatedAmount: take,
		});
		header.allocatedAmount = header.allocatedAmount.plus(take);
		header.unallocatedAmount = header.unallocatedAmount.minus(take);
		if (take.eq(left)) {
			const date = lastDate && lastDate > header.date ? lastDate : header.date;
			await m.query(`UPDATE ${VOUCHER_TABLE[type]} SET "clearanceDate" = $1 WHERE id = $2`, [date, id]);
		}
	}

	// A voucher no longer fully matched is no longer cleared.
	private async unclear(m: EntityManager, row: BankTransactionPayment) {
		await m.query(
			`UPDATE ${VOUCHER_TABLE[row.paymentDocument as BankVoucherType]} SET "clearanceDate" = NULL WHERE id = $1`,
			[row.paymentEntryId],
		);
	}

	// The reconcile and unreconcile actions on a submitted transaction.
	reconcile(companyId: string, name: string, actorId: string, body: unknown) {
		const parsed = reconcileSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		return this.onSubmitted(companyId, name, actorId, "reconcile", async (m, doc, header) => {
			for (const voucher of parsed.data.vouchers) {
				await this.match(m, doc, header, voucher.paymentDocument, voucher.paymentEntryId);
			}
		});
	}

	unreconcile(companyId: string, name: string, actorId: string, body: unknown) {
		const parsed = unreconcileSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		return this.onSubmitted(companyId, name, actorId, "unreconcile", async (m, doc, header) => {
			const row = await m.findOneBy(BankTransactionPayment, {
				parentId: doc.id,
				paymentEntryId: parsed.data.paymentEntryId,
			});
			if (!row) throw invalid("That voucher is not matched with this Bank Transaction");
			await m.delete(BankTransactionPayment, { id: row.id });
			await this.unclear(m, row);
			header.allocatedAmount = header.allocatedAmount.minus(row.allocatedAmount);
			header.unallocatedAmount = header.unallocatedAmount.plus(row.allocatedAmount);
		});
	}

	private onSubmitted(
		companyId: string,
		name: string,
		actorId: string,
		action: string,
		change: (m: EntityManager, doc: Document, header: BankTransaction) => Promise<void>,
	) {
		return this.dataSource.transaction(async (m) => {
			const doc = await m.findOne(Document, {
				where: { companyId, doctype: "Bank Transaction", name },
				lock: { mode: "pessimistic_write" },
			});
			if (!doc) throw new NotFoundException(`Bank Transaction ${name} not found`);
			if (doc.docstatus !== 1) throw invalid(`Bank Transaction ${name} is not submitted`);
			const header = await m.findOneByOrFail(BankTransaction, { id: doc.id });
			await change(m, doc, header);
			await m.save(BankTransaction, header);
			await this.audit.record(m, {
				companyId,
				actorId,
				action: "update",
				entityType: "Bank Transaction",
				entityId: name,
				changes: { action },
			});
		});
	}

	// A payment or journal entry cannot be cancelled while a bank transaction matches it.
	async assertNotReconciled(m: EntityManager, doc: Document) {
		const [matched] = await m.query(
			`SELECT d.name FROM bank_transaction_payments p JOIN documents d ON d.id = p."parentId"
			 WHERE p."paymentEntryId" = $1 AND d.docstatus = 1 LIMIT 1`,
			[doc.id],
		);
		if (matched) {
			throw invalid(
				`Cannot cancel ${doc.doctype} ${doc.name}: it is reconciled with Bank Transaction ${matched.name}`,
			);
		}
	}

	// Vouchers that could match a transaction, best first: same reference number, then the exact amount, then the
	// nearest date.
	async matches(companyId: string, name: string) {
		const m = this.dataSource.manager;
		const doc = await m.findOneBy(Document, { companyId, doctype: "Bank Transaction", name });
		if (!doc) throw new NotFoundException(`Bank Transaction ${name} not found`);
		const header = await m.findOneByOrFail(BankTransaction, { id: doc.id });
		const bank = await m.findOneByOrFail(BankAccount, { id: header.bankAccountId });
		const deposit = header.deposit.gt(0);
		const rows: Row[] = await m.query(
			`SELECT g."voucherType" AS "paymentDocument", g."voucherNo" AS name, d.id AS "paymentEntryId",
				MIN(g."postingDate")::text AS "postingDate", SUM(g.debit - g.credit)::text AS net,
				COALESCE(p."referenceNo", j."chequeNo") AS "referenceNo",
				COALESCE((SELECT SUM(b."allocatedAmount") FROM bank_transaction_payments b JOIN documents bd ON bd.id = b."parentId"
					WHERE b."paymentEntryId" = d.id AND bd.docstatus = 1), 0)::text AS matched
			 FROM gl_entries g
			 JOIN documents d ON d."companyId" = g."companyId" AND d.doctype = g."voucherType" AND d.name = g."voucherNo"
			 LEFT JOIN payment_entries p ON p.id = d.id LEFT JOIN journal_entries j ON j.id = d.id
			 WHERE g."companyId" = $1 AND g."accountId" = $2 AND g."voucherType" IN ('Payment Entry', 'Journal Entry')
				AND d.docstatus = 1 AND NOT g."isReversal"
			 GROUP BY g."voucherType", g."voucherNo", d.id, p."referenceNo", j."chequeNo"`,
			[companyId, bank.accountId],
		);
		const total = this.total(header);
		const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;
		return rows
			.map((row) => {
				const net = new Decimal(row.net);
				const left = net.abs().minus(row.matched);
				return { row, net, left };
			})
			.filter(({ net, left }) => net.gt(0) === deposit && !net.isZero() && left.gt(0))
			.map(({ row, left }) => ({
				paymentDocument: row.paymentDocument,
				paymentEntryId: row.paymentEntryId,
				name: row.name,
				postingDate: row.postingDate,
				referenceNo: row.referenceNo,
				amount: money(left),
				rank:
					(header.referenceNumber && row.referenceNo === header.referenceNumber ? 2 : 0) +
					(left.eq(total) ? 1 : 0),
				distance: Math.abs(day(row.postingDate) - day(header.date)),
			}))
			.sort((a, b) => b.rank - a.rank || a.distance - b.distance);
	}

	// A statement as CSV becomes submitted bank transactions; a line already imported (same account, date, amounts
	// and transaction ID) is skipped. Every line is checked before any is made.
	async importStatement(companyId: string, actorId: string, body: unknown) {
		const parsed = bankStatementImportSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const m = this.dataSource.manager;
		const account = await this.bankAccount(m, companyId, parsed.data.bankAccountId);
		const rows = parseCsv(parsed.data.csv);
		if (!rows.length) throw invalid("The statement has no lines");
		if (!("date" in rows[0]) || !("deposit" in rows[0] || "withdrawal" in rows[0])) {
			throw invalid("The statement needs a Date column and a Deposit or Withdrawal column");
		}
		const number = (value: string | undefined) => (value ?? "").replace(/,/g, "");
		const lines = rows.map((row, index) => {
			const label = `Line ${index + 2}`;
			if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date ?? "")) throw invalid(`${label}: Date must be YYYY-MM-DD`);
			for (const field of ["deposit", "withdrawal"]) {
				if (number(row[field]) && !/^\d+(\.\d{1,2})?$/.test(number(row[field]))) {
					throw invalid(`${label}: ${field === "deposit" ? "Deposit" : "Withdrawal"} must be an amount`);
				}
			}
			const deposit = new Decimal(number(row.deposit) || 0);
			const withdrawal = new Decimal(number(row.withdrawal) || 0);
			if (deposit.gt(0) === withdrawal.gt(0)) throw invalid(`${label}: enter a Deposit or a Withdrawal`);
			return {
				date: row.date,
				bankAccountId: account.id,
				deposit: deposit.toString(),
				withdrawal: withdrawal.toString(),
				description: row.description || null,
				referenceNumber: row["reference number"] || null,
				transactionId: row["transaction id"] || null,
			};
		});
		const imported: string[] = [];
		let skipped = 0;
		for (const line of lines) {
			const [seen] = await m.query(
				`SELECT 1 FROM bank_transactions t JOIN documents d ON d.id = t.id
				 WHERE t."companyId" = $1 AND t."bankAccountId" = $2 AND t.date = $3 AND t.deposit = $4 AND t.withdrawal = $5
				 AND t."transactionId" IS NOT DISTINCT FROM $6 AND d.docstatus = 1 LIMIT 1`,
				[companyId, account.id, line.date, line.deposit, line.withdrawal, line.transactionId],
			);
			if (seen) {
				skipped += 1;
				continue;
			}
			const doc = await this.lifecycle.create(companyId, "Bank Transaction", actorId, {
				series: BANK_TRANSACTION_TABLES.series,
				store: this.store(),
				body: line,
			});
			await this.lifecycle.submit(companyId, "Bank Transaction", doc.name, this.handler(), actorId);
			imported.push(doc.name);
		}
		return { imported, skipped };
	}

	// Bank Clearance: the vouchers through a bank account in a period, with their clearance dates.
	async clearance(
		companyId: string,
		filters: { bankAccountId?: string; fromDate?: string; toDate?: string },
	) {
		const m = this.dataSource.manager;
		if (!filters.bankAccountId) throw invalid("Choose a Bank Account");
		const account = await this.bankAccount(m, companyId, filters.bankAccountId);
		return this.vouchers(
			m,
			companyId,
			account.accountId,
			filters.fromDate ?? "1900-01-01",
			filters.toDate ?? today(),
		);
	}

	private async vouchers(m: EntityManager, companyId: string, glAccountId: string, from: string, to: string) {
		const rows: Row[] = await m.query(
			`SELECT g."voucherType" AS "paymentDocument", g."voucherNo" AS name, d.id AS "paymentEntryId",
				MIN(g."postingDate")::text AS "postingDate",
				SUM(g.debit)::text AS debit, SUM(g.credit)::text AS credit,
				COALESCE(p."clearanceDate", j."clearanceDate")::text AS "clearanceDate",
				COALESCE(p."referenceNo", j."chequeNo") AS "referenceNo"
			 FROM gl_entries g
			 JOIN documents d ON d."companyId" = g."companyId" AND d.doctype = g."voucherType" AND d.name = g."voucherNo"
			 LEFT JOIN payment_entries p ON p.id = d.id LEFT JOIN journal_entries j ON j.id = d.id
			 WHERE g."companyId" = $1 AND g."accountId" = $2 AND g."voucherType" IN ('Payment Entry', 'Journal Entry')
				AND d.docstatus = 1 AND NOT g."isReversal" AND g."postingDate" BETWEEN $3 AND $4
			 GROUP BY g."voucherType", g."voucherNo", d.id, p."clearanceDate", j."clearanceDate", p."referenceNo", j."chequeNo"
			 ORDER BY 4, 2`,
			[companyId, glAccountId, from, to],
		);
		return rows.map((row): Row => ({
			...row,
			debit: money(new Decimal(row.debit)),
			credit: money(new Decimal(row.credit)),
		}));
	}

	// Sets (or clears) clearance dates by hand; a voucher a bank transaction matches keeps the transaction's.
	async setClearance(companyId: string, actorId: string, body: unknown) {
		const parsed = bankClearanceSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		return this.dataSource.transaction(async (m) => {
			for (const [index, entry] of parsed.data.entries.entries()) {
				const label = `Row #${index + 1}`;
				const voucher = await m.findOneBy(Document, {
					companyId,
					id: entry.paymentEntryId,
					doctype: entry.paymentDocument,
				});
				if (!voucher || voucher.docstatus !== 1)
					throw invalid(`${label}: ${entry.paymentDocument} must be submitted`);
				const [matched] = await m.query(
					`SELECT d.name FROM bank_transaction_payments p JOIN documents d ON d.id = p."parentId"
					 WHERE p."paymentEntryId" = $1 AND d.docstatus = 1 LIMIT 1`,
					[voucher.id],
				);
				if (matched)
					throw invalid(`${label}: ${voucher.name} is reconciled with Bank Transaction ${matched.name}`);
				const [posted] = await m.query(
					`SELECT "postingDate"::text AS date FROM ${VOUCHER_TABLE[entry.paymentDocument]} WHERE id = $1`,
					[voucher.id],
				);
				if (entry.clearanceDate && entry.clearanceDate < posted.date) {
					throw invalid(
						`${label}: Clearance date ${entry.clearanceDate} cannot be before Posting Date ${posted.date}`,
					);
				}
				await m.query(
					`UPDATE ${VOUCHER_TABLE[entry.paymentDocument]} SET "clearanceDate" = $1 WHERE id = $2`,
					[entry.clearanceDate, voucher.id],
				);
				await this.audit.record(m, {
					companyId,
					actorId,
					action: "update",
					entityType: voucher.doctype,
					entityId: voucher.name,
					changes: { clearanceDate: entry.clearanceDate },
				});
			}
			return { updated: parsed.data.entries.length };
		});
	}

	// Bank Reconciliation Statement: the balance the books show on a date, the vouchers the bank had not cleared by
	// then, and the balance the bank's statement should show.
	async statement(companyId: string, filters: { bankAccountId?: string; asOf?: string }) {
		const m = this.dataSource.manager;
		if (!filters.bankAccountId) throw invalid("Choose a Bank Account");
		const asOf = filters.asOf ?? today();
		const account = await this.bankAccount(m, companyId, filters.bankAccountId);
		const [balance] = await m.query(
			`SELECT COALESCE(SUM(debit - credit), 0)::text AS amount FROM gl_entries
			 WHERE "companyId" = $1 AND "accountId" = $2 AND "postingDate" <= $3`,
			[companyId, account.accountId, asOf],
		);
		const uncleared = (await this.vouchers(m, companyId, account.accountId, "1900-01-01", asOf)).filter(
			(row) => !row.clearanceDate || row.clearanceDate > asOf,
		);
		const debits = uncleared.reduce((sum, row) => sum.plus(row.debit), ZERO);
		const credits = uncleared.reduce((sum, row) => sum.plus(row.credit), ZERO);
		const books = new Decimal(balance.amount);
		return {
			asOf,
			balanceAsPerBooks: money(books),
			uncleared,
			outstandingDeposits: money(debits),
			outstandingPayments: money(credits),
			calculatedBankBalance: money(books.minus(debits).plus(credits)),
		};
	}

	// A payment entry (with the party given) or a journal entry (against the account given) for a transaction.
	async voucherFrom(
		m: EntityManager,
		source: Document,
		target: "Payment Entry" | "Journal Entry",
		options: { customerId?: string; supplierId?: string; accountId?: string },
	) {
		if (source.docstatus !== 1) throw invalid(`Bank Transaction ${source.name} is not submitted`);
		const header = await m.findOneByOrFail(BankTransaction, { id: source.id });
		if (!header.unallocatedAmount.gt(0))
			throw invalid(`Bank Transaction ${source.name} is already fully reconciled`);
		const bank = await m.findOneByOrFail(BankAccount, { id: header.bankAccountId });
		const deposit = header.deposit.gt(0);
		const amount = header.unallocatedAmount.toString();
		if (target === "Payment Entry") {
			const partyId = deposit ? options.customerId : options.supplierId;
			if (!partyId) throw invalid(`Choose the ${deposit ? "customer who paid" : "supplier who was paid"}`);
			return {
				body: {
					paymentType: deposit ? "Receive" : "Pay",
					postingDate: header.date,
					partyType: deposit ? "Customer" : "Supplier",
					partyId,
					[deposit ? "paidToId" : "paidFromId"]: bank.accountId,
					paidAmount: amount,
					referenceNo: header.referenceNumber ?? header.transactionId,
					referenceDate: header.date,
					remarks: header.description,
					references: [],
					deductions: [],
				},
			};
		}
		if (!options.accountId) throw invalid("Choose the account on the other side of the entry");
		return {
			body: {
				voucherType: "Bank Entry",
				postingDate: header.date,
				chequeNo: header.referenceNumber ?? header.transactionId ?? source.name,
				chequeDate: header.date,
				userRemark: header.description,
				lines: [
					{ accountId: bank.accountId, debit: deposit ? amount : "0", credit: deposit ? "0" : amount },
					{ accountId: options.accountId, debit: deposit ? "0" : amount, credit: deposit ? amount : "0" },
				],
			},
		};
	}
}
